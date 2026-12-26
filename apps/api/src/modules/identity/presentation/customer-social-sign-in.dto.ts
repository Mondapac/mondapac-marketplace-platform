import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** The sign-in providers a Market offers its customers (social sign-in). */
export class SignInProvidersAnswer {
  @ApiProperty({
    enum: ['google', 'facebook'],
    isArray: true,
    description: 'Configured providers; empty hides every provider button.',
  })
  providers!: string[];

  @ApiPropertyOptional({
    description:
      'Google’s public client id for its One Tap window; present only while One Tap is on for the ' +
      'Market.',
  })
  googleOneTapClientId?: string;
}
