import { openai } from "@ai-sdk/openai";
import { streamText, tool } from "ai";
import z from "zod";

streamText({
  model: openai("gpt-4o-mini"),
  tools: {
    test: tool({
      description: "Test",
      inputSchema: z.object({}),
      execute: async (_input: any) => {
        return { ok: true };
      },
    }),
  },
  prompt: "test",
});
