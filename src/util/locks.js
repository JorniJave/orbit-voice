const locks = new Map();

function isLocked(key) {
  return locks.has(key);
}

async function withLock(key, fn) {
  while (locks.has(key)) {
    await locks.get(key);
  }

  let release;
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  locks.set(key, promise);

  try {
    return await fn();
  } finally {
    locks.delete(key);
    release();
  }
}

module.exports = { withLock, isLocked };
