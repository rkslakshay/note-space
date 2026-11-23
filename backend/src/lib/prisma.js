import { PrismaClient } from '@prisma/client';

export const prisma = new PrismaClient({ errorFormat: 'minimal' }); // error messages never echo query arguments
