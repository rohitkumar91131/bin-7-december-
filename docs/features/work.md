# Node Work tasks

## What migrated

Work tasks now live in the local SQLite `work_tasks` table and sync through the private Telegram `Work` channel. Node reads the latest `bean-work-day-v1` file per date and the `bean-work-categories-v1` record. It reuses or creates the Work channel, merges remote tasks by ID and `updated_at`, and stores day/category message IDs so saves edit existing Telegram records instead of posting a new copy each time.

The EJS Work view supports task title, date, category, status, notes, search, date/status filters, create/edit/delete and manual Telegram sync. Task IDs and attachments fields are preserved in the JSON payload for compatibility, though the local screen does not yet attach or open media. Work daily-series renewal and media picker are not migrated yet.

## API

- `GET /api/v1/work?q=&date=&status=&category=` lists SQLite tasks and categories.
- `POST /api/v1/work/sync` imports Telegram Work JSON.
- `POST /api/v1/work/tasks` creates or updates a task and publishes the day/category JSON.
- `DELETE /api/v1/work/tasks/:taskId` removes the task and republishes its day JSON.

## Tests

`tests/telegram-work.test.js` checks channel resolution/create, Work day/category import, local filters, save/edit, delete, invalid tasks and sync overlap guards. `tests/data-store.test.js` checks the table upsert/list/delete functions; `tests/api.test.js` checks route wiring and EJS script parsing.

Run `npm test`.
