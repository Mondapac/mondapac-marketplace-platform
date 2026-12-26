import type { Provider } from '@nestjs/common';
import { PrismaService } from '../../../../platform/persistence/prisma.service';
import {
  SIGN_UP_SOURCE_REPOSITORY,
  type SignUpSourceRepository,
} from '../../application/ports/sign-up-source.repository';
import { PrismaSignUpSourceRepository } from './prisma-sign-up-source.repository';

/** Binds the port of where accounts were created. Only this layer may reach `PrismaService`. */
export const signUpSourceProviders: Provider[] = [
  {
    provide: SIGN_UP_SOURCE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SignUpSourceRepository =>
      new PrismaSignUpSourceRepository(prisma),
  },
];
