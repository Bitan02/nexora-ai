// Stdio MCP server started by Claude Code. stdout carries the protocol: never console.log here.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createApi } from './api.js';
import { readSession } from './session.js';
import { createServer } from './server.js';

await createServer(createApi({ getSession: () => readSession() })).connect(new StdioServerTransport());
