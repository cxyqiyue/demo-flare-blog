import { createCsrfMiddleware, createStart } from "@tanstack/react-start";
import { errorLoggingMiddleware } from "@/lib/middlewares";

export const startInstance = createStart(() => {
  return {
    requestMiddleware: [
      createCsrfMiddleware({
        filter: ({ handlerType }) => handlerType === "serverFn",
      }),
    ],
    functionMiddleware: [errorLoggingMiddleware],
  };
});
