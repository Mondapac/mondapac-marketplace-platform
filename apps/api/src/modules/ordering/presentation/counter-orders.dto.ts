import { ApiProperty } from '@nestjs/swagger';
import type { CounterOrdersView } from '../application/use-cases/seller-view-counter-orders.use-case';
import { DELIVERY_METHODS, type DeliveryMethod } from '../domain/delivery-method';

// The Counter screen's own answers (panel sound, phase 3). The screen stands in front of the
// shop's customers, so these bodies are written field by field and never reuse an order body of
// another page: no customer, address, note, amount or pickup code.

const NAME_OR_NULL = { type: String, nullable: true } as const;

export class CounterLineBody {
  @ApiProperty({ ...NAME_OR_NULL, description: 'Null when the catalogue could not name it.' })
  productName!: string | null;
  @ApiProperty(NAME_OR_NULL)
  variantLabel!: string | null;
  @ApiProperty({ description: 'The units to supply; refunded units are left out.' })
  quantity!: number;
}

export class CounterOrderBody {
  @ApiProperty({ format: 'uuid' })
  sellerOrderId!: string;
  @ApiProperty({ example: 'MP-7K3D-9QXA-1' })
  reference!: string;
  @ApiProperty({ enum: DELIVERY_METHODS })
  deliveryMethod!: DeliveryMethod;
  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description: 'Until when the order waits; null when it has no deadline.',
  })
  acceptBy!: string | null;
  @ApiProperty({ type: [CounterLineBody] })
  lines!: CounterLineBody[];
}

export class CounterOrdersBody {
  @ApiProperty({
    enum: ['manual', 'automatic'],
    description: "The Market's acceptance mode; in `automatic` new orders do not wait.",
  })
  acceptance!: 'manual' | 'automatic';
  @ApiProperty({ description: 'All orders waiting for an answer; `orders` lists the first 50.' })
  waiting!: number;
  @ApiProperty({ type: [CounterOrderBody], description: 'The nearest deadline first.' })
  orders!: CounterOrderBody[];
  @ApiProperty({ type: String, format: 'date-time', description: "The server's clock." })
  now!: string;
}

/** What a tap on the Counter screen did, and nothing of the order. */
export class CounterAnswerBody {
  @ApiProperty({ format: 'uuid' })
  sellerOrderId!: string;
  @ApiProperty({ enum: ['accepted', 'rejected'] })
  answer!: 'accepted' | 'rejected';
}

export const counterOrdersBody = (view: CounterOrdersView): CounterOrdersBody => ({
  acceptance: view.manual ? 'manual' : 'automatic',
  waiting: view.waiting,
  orders: view.orders.map((order) => ({
    sellerOrderId: order.sellerOrderId,
    reference: order.reference,
    deliveryMethod: order.method,
    acceptBy: order.acceptBy?.toString() ?? null,
    lines: order.lines.map((line) => ({
      productName: line.productName,
      variantLabel: line.variantLabel,
      quantity: line.quantity,
    })),
  })),
  now: view.now.toString(),
});
