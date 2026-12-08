/** The views of the Today's tasks page: one per level, the tasks that need the seller, all. */
export const TASKS_VIEWS = ['needs-action', 'critical', 'today', 'review', 'all'] as const;
export type TasksView = (typeof TASKS_VIEWS)[number];
export const isTasksView = (value: unknown): value is TasksView =>
  typeof value === 'string' && (TASKS_VIEWS as readonly string[]).includes(value);
