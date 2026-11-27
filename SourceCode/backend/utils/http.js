// Errors that are safe to show to the user carry an HTTP status and a message.
// Everything else is logged and shown as a generic message, so internal
// details (stack traces, database messages) never reach the browser.
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

export const publicMessage = (error, fallback = "Server Error") =>
  error?.expose ? error.message : fallback;

// Sends the right response for a caught error
export const sendCaught = (res, error, fallback = "Server Error") => {
  if (error instanceof HttpError) {
    return res
      .status(error.status)
      .json({ success: false, message: error.message, msg: error.message });
  }
  console.error(error);
  return res.status(500).json({ success: false, message: fallback, msg: fallback });
};

// JSON sent in a multipart text field (payload / formData)
export const parseJsonField = (text, label = "payload") => {
  if (typeof text !== "string") throw new HttpError(400, `${label} missing`);
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("not an object");
    }
    return value;
  } catch {
    throw new HttpError(400, `${label} is not valid JSON`);
  }
};
