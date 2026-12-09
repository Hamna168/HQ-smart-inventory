/**
 * Middleware to sanitize user input and prevent NoSQL injection (NFR-1.2)
 * Recursively strips keys starting with '$' or containing '.' from req.body, req.query, and req.params
 */
function sanitizeObject(target) {
  if (!target || typeof target !== 'object') return target;

  if (Array.isArray(target)) {
    for (let i = 0; i < target.length; i++) {
      target[i] = sanitizeObject(target[i]);
    }
    return target;
  }

  for (const key of Object.keys(target)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete target[key];
    } else {
      target[key] = sanitizeObject(target[key]);
    }
  }

  return target;
}

export function sanitizeInput(req, res, next) {
  if (req.body) sanitizeObject(req.body);
  if (req.params) sanitizeObject(req.params);
  if (req.query) {
    // Express 5 defines req.query as a getter; shadow it on this request so sanitized values persist
    const sanitizedQuery = sanitizeObject(req.query);
    Object.defineProperty(req, 'query', {
      value: sanitizedQuery,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  next();
}

export default sanitizeInput;
