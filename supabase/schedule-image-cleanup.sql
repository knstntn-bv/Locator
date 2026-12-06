-- Timer-based cleanup is no longer used.
-- If previously scheduled, remove the old job (safe when absent).
select cron.unschedule(jobid) from cron.job where jobname = 'cleanup-event-images';
