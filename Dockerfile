FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8096 DATA_DIR=/data
WORKDIR /app
COPY package.json LICENSE-parliamentarch.txt ./
COPY server ./server
COPY public ./public
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8096
HEALTHCHECK --interval=30s --timeout=4s --start-period=5s CMD wget -qO /dev/null http://127.0.0.1:8096/healthz || exit 1
CMD ["node", "server/index.js"]
