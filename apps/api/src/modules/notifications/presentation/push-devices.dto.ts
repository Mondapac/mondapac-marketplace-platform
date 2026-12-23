import { ApiProperty } from '@nestjs/swagger';
import { PUSH_DELIVERY_REASONS } from '../domain/push-delivery-health';
import { PUSH_SERVICES } from '../domain/push-device';

// Bodies of the phone notification routes (Web Push). No answer holds a push address or key.

export class PushKeysBody {
  @ApiProperty({
    description: 'The browser’s public key: base64url without padding, 87 characters.',
  })
  p256dh!: string;
  @ApiProperty({ description: 'The shared secret: base64url without padding, 22 characters.' })
  auth!: string;
}

export class TurnOnPushDeviceBody {
  @ApiProperty({
    description:
      '`PushSubscription.endpoint`: an https address of a known push service (FCM, Mozilla, Apple, WNS), at most 2048 characters.',
  })
  endpoint!: string;
  @ApiProperty({ type: PushKeysBody, description: '`PushSubscription.toJSON().keys`' })
  keys!: PushKeysBody;
}

export class PushDeviceBody {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: '`<browser>.<system>`, for example `chrome.android`; null when unknown.',
  })
  device!: string | null;
  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
  @ApiProperty({
    format: 'date-time',
    description: 'When the panel last confirmed it; notifications end 30 days after.',
  })
  renewedAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  lastSentAt!: string | null;
  @ApiProperty({
    description: 'Whether it was turned on, or last confirmed, with this very session.',
  })
  current!: boolean;
}

export class OwnPushDevicesBody {
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The `applicationServerKey` to subscribe with; null when phone notifications are off on the platform or in the shop.',
  })
  publicKey!: string | null;
  @ApiProperty({ description: 'The most devices one member may turn on.' })
  limit!: number;
  @ApiProperty({ type: [PushDeviceBody], description: 'The member’s own devices, newest first.' })
  devices!: PushDeviceBody[];
}

export class PushDeliveryAlertBody {
  @ApiProperty({
    enum: PUSH_DELIVERY_REASONS,
    description: 'refused: the service does not accept our key; no-answer: it does not answer.',
  })
  reason!: string;
  @ApiProperty({ format: 'date-time' })
  since!: string;
}

export class PushServiceDeliveryBody {
  @ApiProperty({ enum: PUSH_SERVICES })
  service!: string;
  @ApiProperty({ description: 'Notifications the service took.' })
  sent!: number;
  @ApiProperty({ description: 'Requests it refused for a reason of ours.' })
  refused!: number;
  @ApiProperty({ description: 'Requests without an answer; each retry counts.' })
  failed!: number;
  @ApiProperty({ type: PushDeliveryAlertBody, nullable: true })
  alert!: PushDeliveryAlertBody | null;
}

export class PushDeliveryBody {
  @ApiProperty({ description: 'Whether the server has a key to send with.' })
  ready!: boolean;
  @ApiProperty({ description: 'The hours the counts cover.' })
  hours!: number;
  @ApiProperty({ type: [PushServiceDeliveryBody] })
  services!: PushServiceDeliveryBody[];
}
