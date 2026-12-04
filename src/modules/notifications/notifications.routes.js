const { Router } = require("express");
const { z } = require("zod");
const { authenticate, verifyAccount } = require("../auth/auth.middleware");
const { success, failure } = require("../../shared/http");
const repository = require("./notifications.repository");
const router = Router();
router.use(authenticate, verifyAccount);
const unavailable = (response) =>
  failure(
    response,
    503,
    "NOTIFICATIONS_UNAVAILABLE",
    "Notifications are temporarily unavailable. Please try again.",
  );
router.get("/inbox", async (request, response) => {
  const parsed = z
    .object({
      status: z.enum(["all", "unread", "read"]).default("all"),
      type: z
        .enum([
          "all",
          "assignment",
          "fine",
          "violation",
          "appeal",
          "challan",
          "document",
          "payment",
        ])
        .default("all"),
      sort: z.enum(["newest", "oldest", "unread"]).default("newest"),
      page: z.coerce.number().int().min(1).max(1000000).default(1),
    })
    .safeParse(request.query);
  if (!parsed.success)
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "Invalid notification filters.",
    );
  try {
    return success(
      response,
      await repository.list(request.session.userId, parsed.data),
    );
  } catch {
    return unavailable(response);
  }
});
router.get("/unread-count", async (request, response) => {
  try {
    return success(
      response,
      await repository.unreadCount(request.session.userId),
    );
  } catch {
    return unavailable(response);
  }
});
router.patch("/:id/read", async (request, response) => {
  if (!z.string().uuid().safeParse(request.params.id).success)
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "Invalid notification ID.",
    );
  try {
    const item = await repository.markRead(
      request.session.userId,
      request.params.id,
    );
    return item
      ? success(response, item)
      : failure(
          response,
          404,
          "NOTIFICATION_NOT_FOUND",
          "Notification was not found.",
        );
  } catch {
    return unavailable(response);
  }
});
router.post("/read-all", async (request, response) => {
  try {
    return success(
      response,
      await repository.markAllRead(request.session.userId),
    );
  } catch {
    return unavailable(response);
  }
});
module.exports = { notificationRouter: router };
