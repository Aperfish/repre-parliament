package top.asatorina.tsl;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.ReactiveSecurityContextHolder;
import org.springframework.security.core.context.SecurityContext;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import run.halo.app.plugin.ReactiveSettingFetcher;
import run.halo.mcpserver.api.McpToolAnnotations;
import run.halo.mcpserver.api.McpToolDefinition;
import run.halo.mcpserver.api.McpToolException;
import run.halo.mcpserver.api.McpToolInvocation;
import run.halo.mcpserver.api.McpToolProvider;
import run.halo.mcpserver.api.McpToolResult;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Offers the tools of the house, whatever they are at the moment: it asks the site which there are and passes every call
 * on. So a new tool needs a new version of the site only. Halo has checked the key, and that it may use the tool.
 */
public class HouseToolProvider implements McpToolProvider {

    private static final Logger log = LoggerFactory.getLogger(HouseToolProvider.class);
    private static final Duration FRESH = Duration.ofSeconds(60);
    // Halo gives up on a tool after five seconds.
    private static final Duration PATIENCE = Duration.ofMillis(4500);
    private static final TypeReference<Map<String, Object>> OBJECT = new TypeReference<>() {};

    private final ReactiveSettingFetcher settings;
    private final JsonMapper json = JsonMapper.builder().build();
    private final HttpClient http = HttpClient.newBuilder()
            .version(HttpClient.Version.HTTP_1_1)
            .connectTimeout(Duration.ofSeconds(2))
            .build();
    private volatile Known known = new Known("", 0, List.of());

    private record Connection(String url, String secret) {
        String id() {
            return url + '\n' + secret;
        }
    }

    private record Known(String connection, long at, List<McpToolDefinition> tools) {}

    public HouseToolProvider(ReactiveSettingFetcher settings) {
        this.settings = settings;
    }

    @Override
    public Flux<McpToolDefinition> tools() {
        return connection().flatMapMany(connection -> {
            var last = known;
            var same = last.connection().equals(connection.id());
            if (same && System.nanoTime() - last.at() < FRESH.toNanos()) {
                return Flux.fromIterable(last.tools());
            }
            return send(connection, "tools", null)
                    .map(answer -> {
                        var tools = list(answer.get("tools")).stream().map(this::define).toList();
                        known = new Known(connection.id(), System.nanoTime(), tools);
                        return tools;
                    })
                    .onErrorResume(error -> {
                        log.warn("The house does not say which tools it has: {}", error.toString());
                        // While it restarts, the tools stay listed; calling one tells what is wrong.
                        return Mono.just(same ? last.tools() : List.<McpToolDefinition>of());
                    })
                    .flatMapMany(Flux::fromIterable);
        });
    }

    private McpToolDefinition define(Map<String, Object> tool) {
        var title = (String) tool.get("title");
        var description = (String) tool.get("description");
        var hints = map(tool.get("annotations"));
        var readOnly = Boolean.TRUE.equals(hints.get("readOnly"));
        return McpToolDefinition.builder()
                .name((String) tool.get("name"))
                .title(title)
                .description(description)
                .displayDescription(description.lines().findFirst().orElse(""))
                .category((String) tool.get("category"))
                .inputSchema(map(tool.get("inputSchema")))
                .annotations(new McpToolAnnotations(
                        readOnly, Boolean.TRUE.equals(hints.get("destructive")), readOnly, false, title))
                .permission(invocation -> Mono.just(true))
                .handler(this::call)
                .build();
    }

    private Mono<McpToolResult> call(McpToolInvocation invocation) {
        return Mono.zip(connection(), caller())
                .flatMap(both -> send(
                        both.getT1(),
                        "call",
                        Map.of("tool", invocation.toolName(), "args", invocation.arguments(), "caller", both.getT2())))
                .map(answer -> {
                    if (answer.get("result") instanceof Map<?, ?> result) {
                        return McpToolResult.success(map(result));
                    }
                    var error = map(answer.get("error"));
                    return McpToolResult.error(String.valueOf(error.get("code")), String.valueOf(error.get("message")));
                })
                .onErrorResume(error -> !(error instanceof McpToolException), error -> {
                    log.warn("The house did not answer {}: {}", invocation.toolName(), error.toString());
                    return Mono.just(McpToolResult.error(
                            "UNAVAILABLE", "众议院网站没有正常回应。如果刚才是写入，先用 list_changes 看看有没有写进去，再决定要不要重试。"));
                });
    }

    /**
     * Whose key it is. The MCP server tells other plugins no more than the owner's name, who is the same for all keys, so
     * the key's id and name are read from its token. Should they move, all keys of one owner count as one.
     */
    private Mono<Map<String, Object>> caller() {
        return ReactiveSecurityContextHolder.getContext()
                .map(SecurityContext::getAuthentication)
                .map(token -> {
                    var owner = token.getName();
                    return Map.<String, Object>of(
                            "key", read(token, "keyId", "owner:" + owner), "name", read(token, "keyDisplayName", owner));
                });
    }

    private static String read(Authentication token, String method, String otherwise) {
        try {
            var reader = token.getClass().getDeclaredMethod(method);
            reader.setAccessible(true);
            return reader.invoke(token) instanceof String value && !value.isBlank() ? value : otherwise;
        } catch (ReflectiveOperationException | RuntimeException error) {
            log.warn("The MCP key does not tell its {}: {}", method, error.toString());
            return otherwise;
        }
    }

    private Mono<Connection> connection() {
        return settings.fetch("connection", Connection.class)
                .map(c -> new Connection(tidy(c.url()).replaceAll("/+$", ""), tidy(c.secret())))
                .filter(c -> !c.url().isEmpty() && !c.secret().isEmpty());
    }

    private static String tidy(String value) {
        return value == null ? "" : value.strip();
    }

    private Mono<Map<String, Object>> send(Connection connection, String path, Map<String, Object> body) {
        return Mono.fromFuture(() -> {
                    var request = HttpRequest.newBuilder(URI.create(connection.url() + "/api/agent/" + path))
                            .timeout(PATIENCE)
                            .header("Authorization", "Bearer " + connection.secret());
                    if (body != null) {
                        request.header("Content-Type", "application/json")
                                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)));
                    }
                    return http.sendAsync(request.build(), HttpResponse.BodyHandlers.ofString());
                })
                .map(response -> {
                    if (response.statusCode() == 401) {
                        throw new McpToolException(
                                "NOT_CONNECTED", "众议院不认 Halo 插件里的连接密钥。请管理员在众议院管理台“设置 → Halo 的 MCP”里换新密钥，再填到插件设置里。");
                    }
                    if (response.statusCode() != 200) {
                        throw new IllegalStateException("status " + response.statusCode());
                    }
                    return json.readValue(response.body(), OBJECT);
                });
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) {
        return value instanceof Map<?, ?> ? (Map<String, Object>) value : Map.of();
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> list(Object value) {
        return value instanceof List<?> ? (List<Map<String, Object>>) value : List.of();
    }
}
