import { prisma } from "../lib/db.js";

interface InputDto {
  userId: string;
  weightInGrams: number;
  heightInCentimeters: number;
  age: number;
  bodyFatPercentage: number;
}

interface OutputDto {
  userId: string;
  userName: string;
  weightInGrams: number;
  heightInCentimeters: number;
  age: number;
  bodyFatPercentage: number;
}

export class UpsertUserTrainData {
  async execute(dto: InputDto): Promise<OutputDto> {
    const user = await prisma.user.update({
      where: { id: dto.userId },
      data: {
        weightInGrams: dto.weightInGrams,
        heightInCentimeters: dto.heightInCentimeters,
        age: dto.age,
        bodyFatPercentage: Math.round(dto.bodyFatPercentage * 100),
      },
    });

    return {
      userId: user.id,
      userName: user.name,
      weightInGrams: user.weightInGrams || 0,
      heightInCentimeters: user.heightInCentimeters || 0,
      age: user.age || 0,
      bodyFatPercentage: (user.bodyFatPercentage || 0) / 100,
    };
  }
}
