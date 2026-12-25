// Step "price history": gives the first regular price of every series that has a special price a
// history, so the buyer site can show the special's struck-through "was" price in the operational
// test environment.
//
// The was-price rule (promotions, plan decision 10) shows the earlier price only if the product
// sold at it on at least minDaysAtPrice of the last windowDays days (AU: 28 of 90). The loader
// writes a regular price and its special price on the same day through the API, so the history
// the rule measures would be zero days for ever. The API never takes an effective date from input
// (Q5), so this is the one step that touches the database directly: it moves the dates of the
// first regular price of each series that has a special price back by BACKDATE_DAYS, in one
// transaction, with the table's write-once trigger switched off for that transaction only.
//
// Safe by construction: it runs only on the operational test database (the caller has asserted the
// marker), moves only first prices (no anchor: a price an operator changed later is never touched),
// only forwards in the past (the shift keeps every CHECK: submitted <= effective <= decided order
// and the period never overlaps another), and only rows younger than YOUNGER_THAN_DAYS, so a
// rerun changes nothing.
const BACKDATE_DAYS = 60;
const YOUNGER_THAN_DAYS = 30;

/** Moves the first regular price of each series with a special back; returns how many moved. */
export async function backdateFirstRegularPrices(db) {
  await db.query('BEGIN');
  try {
    await db.query(
      'ALTER TABLE pricing.regular_price_records DISABLE TRIGGER regular_price_records_write_once',
    );
    const moved = await db.query(
      `UPDATE pricing.regular_price_records r
          SET submitted_at = r.submitted_at - make_interval(days => $1),
              effective_from = r.effective_from - make_interval(days => $1),
              decided_at = r.decided_at - make_interval(days => $1)
        WHERE r.anchor_record_id IS NULL
          -- A price set before the seller's approval has no anchor either: only the first moves.
          AND NOT EXISTS (SELECT 1 FROM pricing.regular_price_records e
                           WHERE e.market_id = r.market_id AND e.series_id = r.series_id
                             AND e.effective_from < r.effective_from)
          AND r.effective_from IS NOT NULL
          AND r.effective_from > now() - make_interval(days => $2)
          AND EXISTS (SELECT 1 FROM pricing.special_price_records s
                       WHERE s.market_id = r.market_id AND s.series_id = r.series_id)
        RETURNING r.series_id`,
      [BACKDATE_DAYS, YOUNGER_THAN_DAYS],
    );
    const ids = [...new Set(moved.rows.map((row) => row.series_id))];
    if (ids.length > 0) {
      await db.query(
        `UPDATE pricing.price_series
            SET created_at = least(created_at, now() - make_interval(days => $1))
          WHERE id = ANY($2::uuid[])`,
        [BACKDATE_DAYS, ids],
      );
    }
    await db.query(
      'ALTER TABLE pricing.regular_price_records ENABLE TRIGGER regular_price_records_write_once',
    );
    await db.query('COMMIT');
    return moved.rowCount;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}
