// `apiheron-check`: exit 0 clear, 1 a read field would disappear, 2 not enough
// evidence or the check could not run. CI must fail on any nonzero exit.
import { runCheck } from "./check";

runCheck(process.argv.slice(2), process.env).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Apiheron check failed.",
    );
    process.exitCode = 2;
  },
);
