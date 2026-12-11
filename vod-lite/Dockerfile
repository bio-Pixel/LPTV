FROM node:20-alpine

WORKDIR /app

# Copy only lightweight runtime files (zero npm install needed)
COPY server.js ./
COPY public ./public

# Run as unprivileged built-in node user
USER node

EXPOSE 8089

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8089/api/status >/dev/null 2>&1 || exit 1

CMD ["node", "server.js"]
