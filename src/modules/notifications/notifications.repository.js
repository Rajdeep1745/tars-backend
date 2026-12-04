const { requireDatabase, transaction } = require("../../shared/db");

const selection = `id,title,message,type,reference,
 COALESCE(NULLIF(target,'/manager/violation-types'),CASE type WHEN 'challan' THEN '/owner/challans'
 WHEN 'payment' THEN '/owner/payments' WHEN 'appeal' THEN '/owner/appeals'
 WHEN 'document' THEN '/owner/vehicles' WHEN 'fine' THEN '/manager/notifications' WHEN 'violation' THEN '/manager/notifications' ELSE '/owner/notifications' END) AS target,
 read_at IS NOT NULL AS read,created_at AS "createdAt"`;

async function list(
  userId,
  { status = "all", type = "all", sort = "newest", page = 1 } = {},
) {
  const values = [userId, status, type];
  const where = `owner_id=$1 AND ($2='all' OR ($2='read')=(read_at IS NOT NULL)) AND ($3='all' OR type=$3)`;
  // SQL ordering is selected from constants; user input is never interpolated.
  const order =
    sort === "oldest"
      ? "created_at ASC,id ASC"
      : sort === "unread"
        ? "(read_at IS NOT NULL),created_at DESC,id DESC"
        : "created_at DESC,id DESC";
  return transaction(async (client) => {
    await client.query(
      "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY",
    );
    const [items, totals] = await Promise.all([
      client.query(
        `SELECT ${selection} FROM notifications WHERE ${where} ORDER BY ${order} LIMIT 25 OFFSET $4`,
        [...values, (page - 1) * 25],
      ),
      client.query(
        `SELECT count(*) FILTER (WHERE ${where})::int AS total,
        count(*) FILTER (WHERE read_at IS NULL)::int AS "unreadCount"
        FROM notifications WHERE owner_id=$1`,
        values,
      ),
    ]);
    return { items: items.rows, ...totals.rows[0], page, pageSize: 25 };
  });
}
async function unreadCount(userId) {
  const { rows } = await requireDatabase().query(
    "SELECT count(*)::int AS count FROM notifications WHERE owner_id=$1 AND read_at IS NULL",
    [userId],
  );
  return rows[0];
}
async function markRead(userId, id) {
  const { rows } = await requireDatabase().query(
    `UPDATE notifications SET read_at=COALESCE(read_at,now()) WHERE owner_id=$1 AND id=$2 RETURNING ${selection}`,
    [userId, id],
  );
  return rows[0] ?? null;
}
async function markAllRead(userId) {
  const result = await requireDatabase().query(
    "UPDATE notifications SET read_at=now() WHERE owner_id=$1 AND read_at IS NULL",
    [userId],
  );
  return { markedRead: true, count: result.rowCount };
}
async function deliverDue() {
  await requireDatabase().query("SELECT deliver_due_notifications()");
}
module.exports = { list, unreadCount, markRead, markAllRead, deliverDue };
