# Project Analysis Report - Locator

This report summarizes the technical analysis of the Locator project, identifying potential weaknesses, architectural bottlenecks, and areas for optimization.

## 1. Code Duplication & Structural Weaknesses
- **Shared Pagination Logic:** Both `src/events.ts` and `src/own-events.ts` implement nearly identical patterns for fetching paginated events from Supabase (looping with `offset`, ordering by `start_date` and `id`). 
    - *Recommendation:* Abstract this into a shared utility function in `src/utils/db.ts` to ensure consistent sorting and error handling.
- **UI Logic Bloat:** `src/admin.ts` currently handles four distinct domains: Authentication, User Management, Category Management, and Complex Event Importing. 
    - *Recommendation:* Refactor `src/admin.ts` into specialized modules (e.g., `src/admin/user-manager.ts`, `src/admin/category-manager.ts`).
- **Manual DOM Construction:** The UI relies on heavy manual DOM manipulation (`document.createElement`). This makes the codebase fragile and difficult to test.
    - *Recommendation:* Transition to a component-based approach or at least a "renderer" utility that maps data objects to HTML strings/elements to decouple logic from DOM structure.

## 2. Potential Performance Bottlenecks
- **Memory-Intensive Search Pipeline:** The `events-search` pipeline (specifically `prepare_search.py` and `finalize_search.py`) reads the full `events.json` into memory. As the event database grows, this will lead to increased memory consumption and slower execution.
    - *Recommendation:* Implement a streaming JSON parser or a database-backed search index for large datasets.
- **Database Query Scaling:** `loadEvents` uses a broad range query on `start_date` and `end_date`. Without optimized composite indexes, query performance will degrade linearly with the number of events.
- **Sequential Image Cleanup:** The `cleanup-event-images` function is triggered as a single RPC. For large volumes of images, this may exceed Supabase execution limits.
    - *Recommendation:* Implement a queue-based system (using a table of pending tasks) to process image deletions in smaller batches.

## 3. Maintenance & Reliability Risks
- **Hardcoded Timezone Logic:** Much of the time conversion logic is coupled with `Europe/Moscow`. While currently appropriate, it should be more dynamically handled based on user preferences or event metadata to avoid "magic strings" in core logic.
- **Synchronous JSON Validation:** The `parseEvents` function in `src/events-import.ts` performs a manual token scan for duplicate keys. While robust, it's an O(n) operation on the raw text that could be optimized for very large imports.

## 4. Summary of Recommendations
1. **Refactor `src/admin.ts`** to separate concerns.
2. **Unify Pagination Utilities** to reduce boilerplate in `src/`.
3. **Optimize Search Pipeline** to handle larger datasets without memory exhaustion.
4. **Introduce a UI Component Layer** to move away from manual DOM manipulation.
