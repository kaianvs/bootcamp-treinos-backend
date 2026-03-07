import { openai } from "@ai-sdk/openai";
import { streamText, tool } from "ai";
import z from "zod";

const schema = z.object({
  weightInGrams: z.number().int().nonnegative(),
});

streamText({
  model: openai("gpt-4o-mini"),
  tools: {
    test: tool({
      description: "Test",
      parameters: schema as any,
      execute: async (input: z.infer<typeof schema>) => {
        return input.weightInGrams;
      },
    }),
  },
  prompt: "test",
});
