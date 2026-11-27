// ======================================
// IMMUTABLE SIGNED FIELDS
// What a user signed must never change. This plugin refuses any save() or
// update that touches those paths, so a coding mistake (or a stray admin
// script) cannot silently alter a signed record and break its signature.
// ======================================

export const updateTouches = (update, paths) => {
  const keys = new Set();
  const collect = (obj) =>
    obj && typeof obj === "object" && Object.keys(obj).forEach((k) => keys.add(k));

  collect(update);
  ["$set", "$unset", "$setOnInsert", "$push", "$pull", "$inc"].forEach((op) =>
    collect(update?.[op]),
  );

  return paths.filter((p) =>
    [...keys].some((k) => k === p || k.startsWith(`${p}.`) || p.startsWith(`${k}.`)),
  );
};

export const changedPaths = (doc, paths) => paths.filter((p) => doc.isModified(p));

export const protectPaths = (schema, paths, { skipWhen, queries = true } = {}) => {
  schema.pre("save", function (next) {
    if (this.isNew || skipWhen?.(this)) return next();

    const changed = changedPaths(this, paths);
    if (changed.length) {
      return next(
        new Error(`Signed field cannot be modified: ${changed.join(", ")}`),
      );
    }
    next();
  });

  if (!queries) return;

  const guard = function (next) {
    const hit = updateTouches(this.getUpdate(), paths);
    if (hit.length) {
      return next(new Error(`Signed field cannot be modified: ${hit.join(", ")}`));
    }
    next();
  };

  ["updateOne", "updateMany", "findOneAndUpdate"].forEach((op) =>
    schema.pre(op, guard),
  );
  ["replaceOne", "findOneAndReplace"].forEach((op) =>
    schema.pre(op, function (next) {
      next(new Error("Signed records cannot be replaced"));
    }),
  );
};
