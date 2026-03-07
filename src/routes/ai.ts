import { openai } from "@ai-sdk/openai";
import { convertToModelMessages, stepCountIs, streamText, tool } from "ai";
import { UIMessage } from "ai";
import { fromNodeHeaders } from "better-auth/node";
import { FastifyInstance } from "fastify";
import z from "zod";

import { WeekDay } from "../generated/prisma/enums.js";
import { auth } from "../lib/auth.js";
import { CreateWorkoutPlan } from "../useCases/CreateWorkoutPlan.js";
import { GetUserTrainData } from "../useCases/GetUserTrainData.js";
import { UpsertUserTrainData } from "../useCases/UpsertUserTrainData.js";

export const aiRoutes = async (app: FastifyInstance) => {
  app.post("/ai", async function (request, reply) {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
    });

    if (!session) {
      return reply.status(401).send({
        error: "Unauthorized",
        code: "UNAUTHORIZED",
      });
    }

    const { messages } = request.body as { messages: UIMessage[] };
    const result = streamText({
      model: openai("gpt-4o-mini"),
      system: "",
      tools: {
        getUserTrainData: tool({
          description:
            "Busca os dados de treino do usuário (peso, altura, idade, porcentagem de gordura)",
          parameters: z.object({}),
          execute: async ({}) => {
            const getUserTrainData = new GetUserTrainData();
            return getUserTrainData.execute({ userId: session.user.id });
          },
        }),
        updateUserTrainData: tool({
          description: "Atualiza os dados de treino do usuário",
          parameters: z.object({
            weightInGrams: z
              .number()
              .int()
              .nonnegative()
              .describe("Peso em gramas"),
            heightInCentimeters: z
              .number()
              .int()
              .nonnegative()
              .describe("Altura em centímetros"),
            age: z.number().int().nonnegative().describe("Idade em anos"),
            bodyFatPercentage: z
              .number()
              .nonnegative()
              .max(1)
              .describe("Porcentagem de gordura corporal (1 representa 100%)"),
          }),
          execute: async (input) => {
            const upsertUserTrainData = new UpsertUserTrainData();
            return upsertUserTrainData.execute({
              userId: session.user.id,
              ...input,
            });
          },
        }),
        getWorkoutPlans: tool({
          description: "Lista os planos de treino",
          parameters: z.object({}),
          execute: async ({}) => {
            return { message: "Not implemented yet" };
          },
        }),
        createWorkoutPlan: tool({
          description: "Cria um novo plano de treino completo para o usuário.",
          parameters: z.object({
            name: z.string().describe("Nome do plano de treino"),
            workoutDays: z
              .array(
                z.object({
                  name: z
                    .string()
                    .describe("Nome do dia (ex: Peito e Tríceps, Descanso)"),
                  weekDay: z.enum(WeekDay).describe("Dia da semana"),
                  isRest: z
                    .boolean()
                    .describe("Se é dia de descanso (true) ou treino (false)"),
                  estimatedDurationInSeconds: z
                    .number()
                    .describe(
                      "Duração estimada em segundos (0 para dias de descanso)",
                    ),
                  coverImageUrl: z
                    .string()
                    .url()
                    .describe(
                      "URL da imagem de capa do dia de treino. Usar as URLs de superior ou inferior conforme o foco muscular do dia.",
                    ),
                  exercises: z
                    .array(
                      z.object({
                        order: z.number().describe("Ordem do exercício no dia"),
                        name: z.string().describe("Nome do exercício"),
                        sets: z.number().describe("Número de séries"),
                        reps: z.number().describe("Número de repetições"),
                        restTimeInSeconds: z
                          .number()
                          .describe(
                            "Tempo de descanso entre séries em segundos",
                          ),
                      }),
                    )
                    .describe(
                      "Lista de exercícios (vazia para dias de descanso)",
                    ),
                }),
              )
              .describe(
                "Array com exatamente 7 dias de treino (MONDAY a SUNDAY)",
              ),
          }),
          execute: async (input) => {
            const createWorkoutPlan = new CreateWorkoutPlan();
            return createWorkoutPlan.execute({
              userId: session.user.id,
              name: input.name,
              workoutDays: input.workoutDays,
            });
          },
        }),
      },
      stopWhen: stepCountIs(5),
      messages: await convertToModelMessages(messages),
    });
    const response = result.toUIMessageStreamResponse();
    reply.status(response.status);
    response.headers.forEach((value, key) => {
      reply.header(key, value);
    });
    return reply.send(response.body);
  });
};
