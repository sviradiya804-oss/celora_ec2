require('dotenv').config();
const app = require('./app');
const connectDB = require('./config/database');

// ----------------- TRACE & CRASH HANDLERS -----------------
process.on('uncaughtException', (err) => {
  console.error('[TRACE] Uncaught Exception:', err.stack || err);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[TRACE] Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

process.on('exit', (code) => {
  console.log(`[TRACE] Process exiting with code: ${code}`);
});

process.on('SIGTERM', () => {
  console.log('[TRACE] SIGTERM received. Shutting down gracefully...');
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('[TRACE] SIGINT received. Shutting down gracefully...');
  process.exit(0);
});
// -----------------------------------------------------------

// Connect to database
connectDB(3, 3000) // 3 retries, starting delay of 3 seconds
  .then(() => {
    console.log('[TRACE] Database connected successfully');
    
    // Start the server
    const PORT = process.env.PORT || 5001;
    const server = app.listen(PORT, () => {
      console.log(`[TRACE] Server running on port ${PORT}`);
    });

    // Graceful shutdown on errors
    process.on('unhandledRejection', (err) => {
      console.error(`[TRACE] Unhandled Promise Rejection: ${err.message}`);
      server.close(() => process.exit(1));
    });
  })
  .catch((err) => {
    console.error('[TRACE] Database connection failed:', err);
    process.exit(1);
  });

module.exports = app;