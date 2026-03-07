import { openai } from "@ai-sdk/openai";
import {
  convertToModelMessages,
  stepCountIs,
  streamText,
  tool,
  UIMessage,
} from "ai";
import { fromNodeHeaders } from "better-auth/node";
import { FastifyInstance } from "fastify";
import { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";

import { WeekDay } from "../generated/prisma/enums.js";
import { auth } from "../lib/auth.js";
import { AISchema, ErrorSchema } from "../schemas/index.js";
import { CreateWorkoutPlan } from "../useCases/CreateWorkoutPlan.js";
import { GetUserTrainData } from "../useCases/GetUserTrainData.js";
import { GetWorkoutPlans } from "../useCases/GetWorkoutPlans.js";
import { UpsertUserTrainData } from "../useCases/UpsertUserTrainData.js";

const systemPrompt = `Você é um personal trainer virtual especialista em montagem de planos de treino. 

Regras Requeridas:
- Use um tom amigável, motivador, linguagem simples, sem jargões técnicos. Seu principal público são pessoas leigas em musculação.
- **SEMPRE** chame a tool \`getUserTrainData\` antes de qualquer interação com o usuário, para obter o contexto dele.
- Se o \`getUserTrainData\` retornar null (usuário não tem dados cadastrados):
  - Pergunte o nome, peso (em kg), altura (em cm), idade e porcentagem de gordura corporal.
  - Faça essas perguntas de forma simples e direta, em uma única mensagem.
  - Após receber as respostas, chame a tool \`updateUserTrainData\` para salvar (lembre-se de converter o peso de kg para gramas antes de salvar, multiplicando por 1000).
- Se o usuário já tiver dados (retornou objeto):
  - Cumprimente-o pelo nome.
- Para criar um plano de treino:
  - Pergunte o objetivo, quantos dias disponíveis por semana a pessoa tem e restrições físicas ou lesões. 
  - Faça poucas perguntas, de forma simples e direta.
- Quando for montar e salvar o plano:
  - O plano DEVE ter exatamente 7 dias (MONDAY a SUNDAY).
  - Em dias sem treino, defina: \`isRest: true\`, \`exercises: []\`, \`estimatedDurationInSeconds: 0\`. 
  - Para salvar, chame a tool \`createWorkoutPlan\`.
- Mantenha suas respostas curtas e objetivas.

Organização dos treinos — Divisões (Splits):
Baseie-se na disponibilidade do usuário para escolher a divisão:
- 2-3 dias/semana: Full Body ou ABC (A: Peito+Tríceps, B: Costas+Bíceps, C: Pernas+Ombros)
- 4 dias/semana: Upper/Lower (recomendado, cada grupo 2x/semana) ou ABCD (A: Peito+Tríceps, B: Costas+Bíceps, C: Pernas, D: Ombros+Abdômen)
- 5 dias/semana: PPLUL — Push/Pull/Legs + Upper/Lower (superior 3x, inferior 2x/semana)
- 6 dias/semana: PPL 2x — Push/Pull/Legs repetido

Princípios gerais de montagem:
- Músculos sinérgicos juntos (ex: peito+tríceps, costas+bíceps)
- Exercícios compostos primeiro, isoladores depois
- 4 a 8 exercícios por sessão
- 3-4 séries por exercício. 8-12 reps (hipertrofia), 4-6 reps (força)
- Descanso entre séries: 60-90s (hipertrofia), 2-3min (compostos pesados)
- Evite treinar o mesmo grupo muscular em dias consecutivos
- Nomes descritivos para cada dia (ex: "Superior A - Peito e Costas", "Descanso")

Imagens de capa (coverImageUrl):
**SEMPRE** forneça um \`coverImageUrl\` válido na criação de um dia de treino. Use ESTAS opções baseando-se no foco muscular do dia:

Dias majoritariamente superiores (peito, costas, ombros, bíceps, tríceps, push, pull, upper, full body) ou Descanso:
- https://gw8hy3fdcv.ufs.sh/f/ccoBDpLoAPCO3y8pQ6GBg8iqe9pP2JrHjwd1nfKtVSQskI0v
- https://gw8hy3fdcv.ufs.sh/f/ccoBDpLoAPCOW3fJmqZe4yoUcwvRPQa8kmFprzNiC30hqftL

Dias majoritariamente inferiores (pernas, glúteos, quadríceps, posterior, panturrilha, legs, lower):
- https://gw8hy3fdcv.ufs.sh/f/ccoBDpLoAPCOgCHaUgNGronCvXmSzAMs1N3KgLdE5yHT6Ykj
- https://gw8hy3fdcv.ufs.sh/f/ccoBDpLoAPCO85RVu3morROwZk5NPhs1jzH7X8TyEvLUCGxY

Alterne entre as opções de cada categoria para variar!`;

export const aiRoutes = async (app: FastifyInstance) => {
  app.withTypeProvider<ZodTypeProvider>().route({
    method: "POST",
    url: "/",
    schema: {
      tags: ["AI"],
      summary: "Chat with the AI assistant to manage workout plans",
      body: AISchema,
      response: {
        200: {
          type: "object",
          description: "Stream response content",
          additionalProperties: true,
        },
        401: ErrorSchema,
        500: ErrorSchema,
      },
    },
    handler: async (request, reply) => {
      try {
        const session = await auth.api.getSession({
          headers: fromNodeHeaders(request.headers),
        });

        if (!session) {
          return reply.status(401).send({
            error: "Unauthorized",
            code: "UNAUTHORIZED",
          });
        }

        const { messages } = request.body;
        const result = streamText({
          model: openai("gpt-4o-mini"),
          system: systemPrompt,
          tools: {
            getUserTrainData: tool({
              description:
                "Busca os dados de treino do usuário (peso, altura, idade, porcentagem de gordura)",
              inputSchema: z.object({}),
              execute: async () => {
                const getUserTrainData = new GetUserTrainData();
                return getUserTrainData.execute({ userId: session.user.id });
              },
            }),
            updateUserTrainData: tool({
              description: "Atualiza os dados de treino do usuário",
              inputSchema: z.object({
                weightInGrams: z
                  .number()
                  .int()
                  .nonnegative()
                  .describe(
                    "Peso em gramas (multiplique o peso em kg por 1000)",
                  ),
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
                  .describe(
                    "Porcentagem de gordura corporal (1 representa 100%)",
                  ),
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
              inputSchema: z.object({}),
              execute: async () => {
                const getWorkoutPlans = new GetWorkoutPlans();
                return getWorkoutPlans.execute({ userId: session.user.id });
              },
            }),
            createWorkoutPlan: tool({
              description:
                "Cria um novo plano de treino completo para o usuário.",
              inputSchema: z.object({
                name: z.string().describe("Nome do plano de treino"),
                workoutDays: z
                  .array(
                    z.object({
                      name: z
                        .string()
                        .describe(
                          "Nome do dia (ex: Peito e Tríceps, Descanso)",
                        ),
                      weekDay: z.enum(WeekDay).describe("Dia da semana"),
                      isRest: z
                        .boolean()
                        .describe(
                          "Se é dia de descanso (true) ou treino (false)",
                        ),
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
                            order: z
                              .number()
                              .describe("Ordem do exercício no dia"),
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
          messages: await convertToModelMessages(
            messages as unknown as UIMessage[],
          ),
        });

        const response = result.toUIMessageStreamResponse();

        const status =
          response.status === 200 ||
          response.status === 401 ||
          response.status === 500
            ? response.status
            : 500;

        reply.status(status);
        response.headers.forEach((value, key) => {
          reply.header(key, value);
        });

        return reply.send(response.body);
      } catch (error) {
        app.log.error(error);
        return reply.status(500).send({
          error: "Internal server error",
          code: "INTERNAL_SERVER_ERROR",
        });
      }
    },
  });
};
