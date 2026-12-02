import userEventLibrary from "@testing-library/user-event";

type UserEvent = ReturnType<typeof userEventLibrary.setup>;

function fresh(): UserEvent {
  return userEventLibrary.setup({ delay: null });
}

export const userEvent = new Proxy({} as UserEvent, {
  get: (_target, property) => (...args: unknown[]) => {
    const api = fresh();
    return (Reflect.get(api, property) as (...rest: unknown[]) => unknown).apply(api, args);
  },
});

export function setupUserEvent(): UserEvent {
  return fresh();
}
