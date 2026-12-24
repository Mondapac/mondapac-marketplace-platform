import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';

/**
 * Uses the part of a picked picture the crop dialog opens with. The button is drawn while the
 * picture is still being read and works only after that, so this waits until it is on: a press
 * before is lost, as it is for an admin.
 */
export async function useCrop() {
  const use = await screen.findByRole<HTMLButtonElement>('button', { name: 'Use this part' });
  await waitFor(() => expect(use.disabled).toBe(false));
  fireEvent.click(use);
}
