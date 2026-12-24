import { act, fireEvent, screen, within } from '@testing-library/react';

// jsdom draws no modal: a spec that has no stub of its own gets this one by importing the file.
if (!('showModal' in HTMLDialogElement.prototype)) {
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
}

/**
 * Answers the open "Remove …?" question (docs/design/delete-confirmation.md) and waits for the step,
 * which runs after the dialog has closed. Fails when no question is open.
 */
export async function agree(label: string | RegExp = 'Remove', title: RegExp = /\?$/u) {
  const question = within(screen.getByRole('dialog', { name: title }));
  await act(async () => {
    fireEvent.click(question.getByRole('button', { name: label }));
    await new Promise((done) => setTimeout(done, 0));
  });
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
}
