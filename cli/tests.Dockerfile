FROM oven/bun:1.4.5-slim

# Install tools needed by tests (ssh-keygen, git, nano)
RUN apt-get update && apt-get install -y openssh-client git nano && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN chown bun:bun /app

# Copy workspace config for layer caching
COPY --chown=bun:bun package.json bun.lock ./
COPY --chown=bun:bun cli/package.json cli/
COPY --chown=bun:bun website/package.json website/
COPY --chown=bun:bun docs-site/package.json docs-site/

USER bun

# Install dependencies
RUN bun install --frozen-lockfile

# Copy source and tests
COPY --chown=bun:bun cli/ cli/
COPY --chown=bun:bun .github/workflows/publish-aur-package.yml .github/workflows/publish-aur-package.yml

# Run unit tests only (e2e has a dedicated Docker image/job)
ENTRYPOINT ["bun", "test", "--isolate", "/app/cli/src/tests"]
