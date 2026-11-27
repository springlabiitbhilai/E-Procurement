// Shared form components. Class strings and helpers live in formStyles.js.

/* ---------- Components ---------- */

// Page background + centered column. Put <BackButton /> as first child.
export const FormPage = ({ children, width = "max-w-6xl" }) => (
  <div className="min-h-screen bg-[#d6e3da] p-4 sm:p-6 md:p-8">
    <div className={`${width} mx-auto space-y-6`}>{children}</div>
  </div>
);

// White card, thick teal top, centered title. `steps` = [[title, sub], ...]
// `status` = optional node under the description (e.g. draft badge)
export const FormHeader = ({ title, description, steps, status }) => (
  <header className="bg-white rounded-2xl border border-[#124559] border-t-[6px] shadow-sm p-5 sm:p-7">
    <div className="flex flex-col items-center text-center gap-3">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-[#01161e]">
          {title}
        </h1>
        {description && (
          <p className="text-sm text-gray-500 mt-1 max-w-2xl mx-auto">
            {description}
          </p>
        )}
      </div>
      {status}
    </div>

    {steps?.length > 0 && (
      <ol
        className={`mt-5 grid grid-cols-1 gap-2 text-sm ${
          steps.length === 2
            ? "sm:grid-cols-2"
            : steps.length >= 4
              ? "sm:grid-cols-2 lg:grid-cols-4"
              : "sm:grid-cols-3"
        }`}
      >
        {steps.map(([stepTitle, sub], i) => (
          <li
            key={stepTitle}
            className="flex items-center gap-3 rounded-xl bg-[#eef4f1] border border-[#aec3b0] px-3 py-2"
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#124559] text-white text-xs font-bold">
              {i + 1}
            </span>
            <span>
              <span className="block font-medium text-[#124559]">
                {stepTitle}
              </span>
              {sub && (
                <span className="block text-xs text-gray-500">{sub}</span>
              )}
            </span>
          </li>
        ))}
      </ol>
    )}
  </header>
);

// Card with a heading (no numbers)
export const Section = ({ title, description, actions, children }) => (
  <section className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 sm:p-6">
    {title && (
      <div className="mb-5 pb-4 border-b border-gray-100 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-semibold text-[#01161e]">
            {title}
          </h2>
          {description && (
            <p className="text-sm text-gray-500 mt-0.5">{description}</p>
          )}
        </div>
        {actions}
      </div>
    )}
    {children}
  </section>
);

export const Label = ({ htmlFor, children, required }) => (
  <label
    htmlFor={htmlFor}
    className="block text-sm font-medium mb-1.5 text-gray-700"
  >
    {children}
    {required && <span className="text-red-500 ml-0.5">*</span>}
  </label>
);

// Error message right under the field it belongs to. `field-error` is used
// to scroll to the first problem.
export const FieldError = ({ message }) =>
  message ? (
    <p role="alert" className="field-error text-red-600 text-sm mt-1">
      {message}
    </p>
  ) : null;

// Read-only label/value pairs (project details etc.)
// items = [[label, value, extraClass?], ...]
export const InfoGrid = ({ items }) => (
  <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4">
    {items.map(([label, value, span]) => (
      <div key={label} className={span || ""}>
        <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">
          {label}
        </dt>
        <dd className="mt-1 text-sm font-medium text-gray-800 break-words">
          {value || value === 0 ? value : "—"}
        </dd>
      </div>
    ))}
  </dl>
);

// Bottom bar with the submit button. `message` shows on the left.
export const SubmitBar = ({ message, error, children }) => (
  <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
    {error ? (
      <p role="alert" className="text-red-600 text-sm font-medium">
        {error}
      </p>
    ) : (
      <p className="text-sm text-gray-500">{message}</p>
    )}
    <div className="flex flex-col sm:flex-row gap-3">{children}</div>
  </div>
);
