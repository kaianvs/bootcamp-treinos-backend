import dayjs from "dayjs";
import isoWeek from "dayjs/plugin/isoWeek.js";
import utc from "dayjs/plugin/utc.js";
import weekday from "dayjs/plugin/weekday.js";

import { prisma } from "../lib/db.js";

dayjs.extend(utc);
dayjs.extend(isoWeek);
dayjs.extend(weekday);

interface InputDto {
  userId: string;
  from: string;
  to: string;
}

export interface OutputDto {
  workoutStreak: number;
  consistencyByDay: Record<
    string,
    {
      workoutDayCompleted: boolean;
      workoutDayStarted: boolean;
    }
  >;
  completedWorkoutsCount: number;
  conclusionRate: number;
  totalTimeInSeconds: number;
}

export class GetStats {
  async execute(dto: InputDto): Promise<OutputDto> {
    const fromDate = dayjs.utc(dto.from).startOf("day");
    const toDate = dayjs.utc(dto.to).endOf("day");

    // Get all sessions for the user within the date range
    const sessionsInRange = await prisma.workoutSession.findMany({
      where: {
        workoutDay: {
          workoutPlan: {
            userID: dto.userId,
          },
        },
        startedAt: {
          gte: fromDate.toDate(),
          lte: toDate.toDate(),
        },
      },
      include: {
        workoutDay: true,
      },
      orderBy: {
        startedAt: "asc",
      },
    });

    let completedWorkoutsCount = 0;
    let totalTimeInSeconds = 0;
    const consistencyByDay: Record<
      string,
      { workoutDayCompleted: boolean; workoutDayStarted: boolean }
    > = {};

    for (const session of sessionsInRange) {
      const dateKey = dayjs.utc(session.startedAt).format("YYYY-MM-DD");

      if (!consistencyByDay[dateKey]) {
        consistencyByDay[dateKey] = {
          workoutDayStarted: false,
          workoutDayCompleted: false,
        };
      }

      consistencyByDay[dateKey].workoutDayStarted = true;

      // Note: we consider both regular days and rest days (since tasks instruction says:
      // "Dias de descanso (isRest = true) também devem ser contabilizados caso eles sejam iniciados e/ou concluídos.")
      if (session.completedAt) {
        consistencyByDay[dateKey].workoutDayCompleted = true;
        completedWorkoutsCount++;

        const elapsedSeconds = dayjs(session.completedAt).diff(
          dayjs(session.startedAt),
          "second",
        );
        totalTimeInSeconds += Math.max(0, elapsedSeconds);
      }
    }

    const totalSessions = sessionsInRange.length;
    const conclusionRate =
      totalSessions > 0 ? completedWorkoutsCount / totalSessions : 0;

    // -------------------------------------------------------------------------
    // Streak Calculation
    // Using similar logic from GetHomeData, checking all historic sessions
    // -------------------------------------------------------------------------
    let workoutStreak = 0;
    const allCompletedSessions = await prisma.workoutSession.findMany({
      where: {
        workoutDay: {
          workoutPlan: {
            userID: dto.userId,
          },
        },
        completedAt: { not: null },
      },
      orderBy: {
        startedAt: "desc",
      },
    });

    if (allCompletedSessions.length > 0) {
      const completedDatesSet = new Set(
        allCompletedSessions.map((session) =>
          dayjs.utc(session.startedAt).format("YYYY-MM-DD"),
        ),
      );

      let currentDateToCheck: dayjs.Dayjs | null = dayjs.utc().startOf("day");

      // If today is completed, start streak at 1, otherwise check from yesterday
      if (completedDatesSet.has(currentDateToCheck.format("YYYY-MM-DD"))) {
        workoutStreak++;
        currentDateToCheck = currentDateToCheck.subtract(1, "day");
      } else {
        // If today is NOT completed, checking yesterday to see if streak is still alive
        currentDateToCheck = currentDateToCheck.subtract(1, "day");
        if (completedDatesSet.has(currentDateToCheck.format("YYYY-MM-DD"))) {
          // It will enter the while loop
        } else {
          // no streak active since neither today nor yesterday has completion
          currentDateToCheck = null;
        }
      }

      while (
        currentDateToCheck &&
        completedDatesSet.has(currentDateToCheck.format("YYYY-MM-DD"))
      ) {
        workoutStreak++;
        currentDateToCheck = currentDateToCheck.subtract(1, "day");
      }
    }

    return {
      workoutStreak,
      consistencyByDay,
      completedWorkoutsCount,
      conclusionRate,
      totalTimeInSeconds,
    };
  }
}
