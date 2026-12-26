import type { Client } from 'pg';

const LOCK_NOT_AVAILABLE = '55P03';

/**
 * The SQLSTATE a TRUNCATE ... CASCADE is refused with, or `truncated`. It locks every table that refers
 * to this one, so beside a spec that writes them it could end in a deadlock, there or here. It gives up
 * its locks well before PostgreSQL looks for a deadlock (1 s), and tries again.
 */
export async function truncateRefusal(owner: Client, table: string): Promise<string> {
  await owner.query(`SET lock_timeout = '200ms'`);
  try {
    for (let tries = 0; ; tries += 1) {
      try {
        await owner.query(`TRUNCATE ${table} CASCADE`);
        return 'truncated';
      } catch (error) {
        const { code } = error as { code: string };
        if (code !== LOCK_NOT_AVAILABLE || tries >= 50) return code;
        await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 80));
      }
    }
  } finally {
    await owner.query('RESET lock_timeout');
  }
}
