/** A `DATE` column as Prisma has it: midnight UTC of the day. */
export const dayColumn = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

export const dayOf = (column: Date): string => column.toISOString().slice(0, 10);
