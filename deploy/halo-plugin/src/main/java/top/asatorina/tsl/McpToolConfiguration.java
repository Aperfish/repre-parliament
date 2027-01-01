package top.asatorina.tsl;

import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import run.halo.app.plugin.ReactiveSettingFetcher;

/** Without Halo's MCP server there is nobody to offer the tools to, and its classes are not there either. */
@Configuration
@ConditionalOnClass(name = "run.halo.mcpserver.api.McpToolProvider")
public class McpToolConfiguration {

    @Bean
    HouseToolProvider houseToolProvider(ReactiveSettingFetcher settings) {
        return new HouseToolProvider(settings);
    }
}
