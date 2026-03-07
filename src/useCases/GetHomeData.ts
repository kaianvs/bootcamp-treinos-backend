import dayjs from "dayjs";
import isoWeek from "dayjs/plugin/isoWeek.js";
import utc from "dayjs/plugin/utc.js";
import weekday from "dayjs/plugin/weekday.js";

import { NotFoundError } from "../errors/index.js";
import { WeekDay } from "../generated/prisma/enums.js";
import { prisma } from "../lib/db.js";

dayjs.extend(utc);
dayjs.extend(isoWeek);
dayjs.extend(weekday);

interface InputDto {
  userId: string;
  date: string;
}

export interface OutputDto {
  activeWorkoutPlanId: string;
  todayWorkoutDay: {
    workoutPlanId: string;
    id: string;
    name: string;
    isRest: boolean;
    weekDay: WeekDay;
    estimatedDurationInSeconds: number;
    coverImageUrl: string | undefined;
    exercisesCount: number;
  } | null;
  workoutStreak: number;
  consistencyByDay: Record<
    string,
    { workoutDayCompleted: boolean; workoutDayStarted: boolean }
  >;
}

export class GetHomeData {
  async execute(dto: InputDto): Promise<OutputDto> {
    const targetDate = dayjs.utc(dto.date);

    // 1. Find active workout plan
    const activeWorkoutPlan = await prisma.workoutPlan.findFirst({
      where: {
        userID: dto.userId,
        isActive: true,
      },
      include: {
        workoutDays: {
          include: {
            exercises: true,
          },
        },
      },
    });

    if (!activeWorkoutPlan) {
      throw new NotFoundError("Active workout plan not found");
    }

    // 2. Find today's workout day
    const dayOfWeek = targetDate.day(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
    const weekDaysMap: Record<number, WeekDay> = {
      0: WeekDay.SUN,
      1: WeekDay.MON,
      2: WeekDay.TUE,
      3: WeekDay.WED,
      4: WeekDay.THU,
      5: WeekDay.FRI,
      6: WeekDay.SAT,
    };
    const targetWeekDayEnum = weekDaysMap[dayOfWeek];

    const todayWorkoutDayRecord = activeWorkoutPlan.workoutDays.find(
      (day) => day.weekDay === targetWeekDayEnum,
    );

    const todayWorkoutDay = todayWorkoutDayRecord
      ? {
          workoutPlanId: todayWorkoutDayRecord.workoutPlanID,
          id: todayWorkoutDayRecord.id,
          name: todayWorkoutDayRecord.name,
          isRest: todayWorkoutDayRecord.isRest,
          weekDay: todayWorkoutDayRecord.weekDay,
          estimatedDurationInSeconds:
            todayWorkoutDayRecord.estimatedDurationInSeconds,
          coverImageUrl: todayWorkoutDayRecord.coverImageUrl ?? undefined,
          exercisesCount: todayWorkoutDayRecord.exercises.length,
        }
      : null;

    // 3. Calculate workout streak
    let workoutStreak = 0;
    const completedSessions = await prisma.workoutSession.findMany({
      where: {
        workoutDay: {
          workoutPlanID: activeWorkoutPlan.id,
        },
        completedAt: { not: null },
      },
      orderBy: {
        startedAt: "desc",
      },
    });

    if (completedSessions.length > 0) {
      // Create a set of unique completed dates (YYYY-MM-DD)
      const completedDatesSet = new Set(
        completedSessions.map((session) =>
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
          // we will enter the while loop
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

    // 4. Build consistencyByDay
    const startOfWeek = targetDate.startOf("week"); // Assuming week starts on Sunday
    const endOfWeek = targetDate.endOf("week");

    const sessionsInWeek = await prisma.workoutSession.findMany({
      where: {
        workoutDay: {
          workoutPlanID: activeWorkoutPlan.id,
        },
        startedAt: {
          gte: startOfWeek.toDate(),
          lte: endOfWeek.toDate(),
        },
      },
    });

    const consistencyByDay: Record<
      string,
      { workoutDayCompleted: boolean; workoutDayStarted: boolean }
    > = {};

    // Initialize all 7 days with false
    for (let i = 0; i < 7; i++) {
      const dateKey = startOfWeek.add(i, "day").format("YYYY-MM-DD");
      consistencyByDay[dateKey] = {
        workoutDayCompleted: false,
        workoutDayStarted: false,
      };
    }

    // Populate with actual session data
    for (const session of sessionsInWeek) {
      const dateKey = dayjs.utc(session.startedAt).format("YYYY-MM-DD");
      if (consistencyByDay[dateKey]) {
        consistencyByDay[dateKey].workoutDayStarted = true;
        if (session.completedAt) {
          consistencyByDay[dateKey].workoutDayCompleted = true;
        }
      }
    }

    return {
      activeWorkoutPlanId: activeWorkoutPlan.id,
      todayWorkoutDay,
      workoutStreak,
      consistencyByDay,
    };
  }
}
