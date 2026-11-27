import { HttpError } from "../utils/http.js";

// Joi options: report every problem, convert numeric strings, and do not wrap
// field names in quotes so messages read naturally ("email must be ...").
const OPTIONS = {
  abortEarly: false,
  convert: true,
  errors: { wrap: { label: false } },
};

// Route middleware: validate({ params, query, body }) with Joi schemas.
// The validated (cleaned) values are placed on req.valid. req.body itself is
// never changed: signed payloads must reach the controller exactly as the user
// signed them, so nothing may be trimmed, converted or stripped.
export const validate =
  ({ params, query, body } = {}) =>
  (req, res, next) => {
    const valid = {};
    const problems = [];

    for (const [part, schema] of Object.entries({ params, query, body })) {
      if (!schema) continue;

      const { error, value } = schema.validate(req[part] ?? {}, OPTIONS);

      if (error) {
        problems.push(
          ...error.details.map((d) => ({
            field: d.path.join("."),
            message: d.message,
          })),
        );
      } else {
        valid[part] = value;
      }
    }

    if (problems.length) {
      // `msg` is kept because some older screens read it instead of `message`
      return res.status(400).json({
        success: false,
        message: problems[0].message,
        msg: problems[0].message,
        errors: problems,
      });
    }

    req.valid = valid;
    next();
  };

// For JSON that arrives inside a multipart text field: validate it in the
// controller after parsing. Throws a 400 HttpError when it does not match.
export const assertValid = (schema, value, label = "Request") => {
  const { error } = schema.validate(value, OPTIONS);

  if (error) {
    throw new HttpError(400, `${label}: ${error.details[0].message}`);
  }
};
