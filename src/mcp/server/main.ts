import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createFinancialServer } from './financial-server.js';

const server = createFinancialServer();
try { await server.connect(new StdioServerTransport()); }
catch { console.error('Financial MCP server failed to initialize'); process.exitCode = 1; }
