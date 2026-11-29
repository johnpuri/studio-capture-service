FROM mcr.microsoft.com/playwright:v1.49.0-jammy

WORKDIR /app

# Run as non-root user for security sandbox
USER pwuser

COPY --chown=pwuser:pwuser package*.json ./
RUN npm ci --only=production

COPY --chown=pwuser:pwuser . .

CMD ["node", "index.js"]
