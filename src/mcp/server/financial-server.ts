import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { argsSchema, createFinancialTools } from '../../tools/registry.js';
import { createDataProvider } from '../../services/financial-data.js';

export function createFinancialServer() {
  const server = new McpServer({ name: 'market-sentinel-financial', version: '1.0.0' });
  const registry = createDataProvider();
  for (const { function: definition } of registry.definitions()) {
    server.registerTool(definition.name, { description: definition.description, inputSchema: argsSchema }, async (args, extra) => {
      const execution = await registry.execute(definition.name, args, extra.signal);
      return { content: [{ type: 'text', text: JSON.stringify(execution.result) }], structuredContent: execution.result, isError: execution.status !== 'success' };
    });
  }
  return server;
}
