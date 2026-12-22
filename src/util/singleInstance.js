const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

function isProcessAlive(pid) {
  if (!pid || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM = process exists, we just can't signal it
    return err && err.code === 'EPERM';
  }
}

/**
 * Exclusive lock keyed by bot token hash.
 * Prevents two processes from logging in with the same Discord token.
 */
function assertSingleInstance(token, botName = 'bot') {
  if (!token) {
    console.error(`[${botName}] TOKEN missing — cannot start.`);
    process.exit(1);
  }

  const hash = crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 24);
  const lockPath = path.join(os.tmpdir(), `orbit-bot-${hash}.lock`);

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(
        fd,
        JSON.stringify({
          pid: process.pid,
          bot: botName,
          startedAt: new Date().toISOString(),
        })
      );
      fs.closeSync(fd);

      const release = () => {
        try {
          if (!fs.existsSync(lockPath)) return;
          const data = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
          if (data.pid === process.pid) fs.unlinkSync(lockPath);
        } catch {
          /* ignore */
        }
      };

      process.on('exit', release);
      for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        try {
          process.on(sig, () => {
            release();
            process.exit(0);
          });
        } catch {
          /* signal not supported on this platform */
        }
      }

      return lockPath;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;

      let existing = null;
      try {
        existing = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      } catch {
        try {
          fs.unlinkSync(lockPath);
        } catch {
          /* ignore */
        }
        continue;
      }

      if (existing?.pid && isProcessAlive(existing.pid)) {
        console.error(
          `[${botName}] Уже запущен (PID ${existing.pid}). ` +
            `Нельзя два процесса на одном токене — остановите старый и попробуйте снова.`
        );
        process.exit(1);
      }

      try {
        fs.unlinkSync(lockPath);
      } catch {
        /* ignore */
      }
    }
  }

  console.error(`[${botName}] Не удалось захватить single-instance lock.`);
  process.exit(1);
}

module.exports = { assertSingleInstance };
