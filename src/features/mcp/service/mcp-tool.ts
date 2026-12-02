import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { output, ZodType } from "zod";
import type { OAuthScopeRequest } from "@/features/oauth-provider/schema/oauth-provider.schema";
import { isSuperAdmin } from "@/lib/auth/access";
import type { McpToolContext } from "./mcp.types";
import { canAccessTool, createScopeErrorResult } from "./mcp-tool-utils";

type McpToolTextContent = {
  type: "text";
  text: string;
};

type McpToolErrorResult = {
  content: McpToolTextContent[];
  isError: true;
};

type McpToolSuccessResult = {
  content: McpToolTextContent[];
  isError?: false;
  structuredContent?: Record<string, unknown>;
};

export type McpToolResult = McpToolErrorResult | McpToolSuccessResult;

interface McpToolBase<TOutputSchema extends ZodType | undefined = ZodType> {
  description: string;
  name: string;
  outputSchema?: TOutputSchema;
  requiredScopes: OAuthScopeRequest;
  /** Match the Web permission for global management writes, including implicit writes. */
  requiredRole?: "super-admin";
}

interface McpToolWithInput<
  TInputSchema extends ZodType = ZodType,
  TOutputSchema extends ZodType | undefined = ZodType,
> extends McpToolBase<TOutputSchema> {
  handler: (
    args: output<TInputSchema>,
    context: McpToolContext,
  ) => McpToolResult | Promise<McpToolResult>;
  inputSchema: TInputSchema;
}

interface McpToolWithoutInput<
  TOutputSchema extends ZodType | undefined = ZodType,
> extends McpToolBase<TOutputSchema> {
  handler: (context: McpToolContext) => McpToolResult | Promise<McpToolResult>;
}

export type McpToolDefinition =
  | McpToolWithInput<ZodType, ZodType | undefined>
  | McpToolWithoutInput<ZodType | undefined>;

export function defineMcpTool<
  TInputSchema extends ZodType,
  TOutputSchema extends ZodType | undefined = undefined,
>(
  tool: McpToolWithInput<TInputSchema, TOutputSchema>,
): McpToolWithInput<TInputSchema, TOutputSchema>;
export function defineMcpTool<
  TOutputSchema extends ZodType | undefined = undefined,
>(tool: McpToolWithoutInput<TOutputSchema>): McpToolWithoutInput<TOutputSchema>;
export function defineMcpTool(tool: McpToolDefinition): McpToolDefinition {
  return tool;
}

function getToolAccessError(
  context: McpToolContext,
  tool: McpToolDefinition,
): McpToolErrorResult | null {
  if (!canAccessTool(context, tool.requiredScopes)) {
    return createScopeErrorResult(context, tool.requiredScopes);
  }
  if (
    tool.requiredRole === "super-admin" &&
    (!context.session || !isSuperAdmin(context.session.user, context.env))
  ) {
    return {
      content: [
        { type: "text", text: "Super-admin access is required for this tool." },
      ],
      isError: true,
    };
  }
  return null;
}

export function registerMcpTool(
  server: McpServer,
  context: McpToolContext,
  tool: McpToolDefinition,
) {
  if ("inputSchema" in tool) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.inputSchema,
        outputSchema: tool.outputSchema,
      },
      async (args: output<typeof tool.inputSchema>) => {
        const accessError = getToolAccessError(context, tool);
        if (accessError) return accessError;

        return await tool.handler(args, context);
      },
    );

    return;
  }

  server.registerTool(
    tool.name,
    {
      description: tool.description,
      outputSchema: tool.outputSchema,
    },
    async (_extra) => {
      const accessError = getToolAccessError(context, tool);
      if (accessError) return accessError;

      return await tool.handler(context);
    },
  );
}
