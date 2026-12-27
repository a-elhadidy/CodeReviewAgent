import type { McpStdioServerConfig } from '@anthropic-ai/claude-agent-sdk';

/**
 * Model Context Protocol (MCP) server configurations
 *
 * 1. GitHub - PR and repository data
 * 2. ESLint - Linting and style analysis
 *
 * Tools are exposed to agents as mcp__<server>__<tool>,
 * e.g. mcp__github__get_pull_request_files or mcp__eslint__lint-files.
 *
 * Documentation:
 * - MCP Protocol: https://modelcontextprotocol.io
 * - GitHub MCP: https://github.com/modelcontextprotocol/servers-archived/tree/main/src/github
 * - ESLint MCP: https://eslint.org/docs/latest/use/mcp
 */
export const mcpServersConfig = {
  /**
   * GitHub MCP Server
   *
   * GITHUB_TOKEN is optional, but recommended for private repos and higher rate limits.
   * The server expects it under the name GITHUB_PERSONAL_ACCESS_TOKEN.
   */
  github: {
    type: 'stdio' as const,
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    // A getter, because ES imports are evaluated before main.ts calls dotenv.config().
    // Reading the token here directly would capture it before .env is loaded.
    get env(): Record<string, string> {
      return { GITHUB_PERSONAL_ACCESS_TOKEN: process.env.GITHUB_TOKEN || '' };
    }
  },

  /**
   * ESLint MCP Server
   *
   * Runs locally and needs no authentication. It can only lint files on disk.
   */
  eslint: {
    type: 'stdio' as const,
    command: 'npx',
    args: ['-y', '@eslint/mcp@latest'],
    env: {}
  }
} satisfies Record<string, McpStdioServerConfig>;
