// The script a journey session starts Electron with: it sets the session's profile and keeps the app out of the user's
// way, then runs the app's main. Apart from the session, so what it sets up can be read without starting an app.
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

export interface Bootstrap {
	/** The app's main script (a path, or a URL), imported once the profile is set. */
	readonly main: string;
	/** Keep drawing every frame, and timers at full speed, while covered or in the background: on unless false. */
	readonly unthrottled?: boolean;
	/** Lines run before the app's main: stand-ins and recorders for what a journey checks. */
	readonly prelude?: readonly string[];
}

/** The bootstrap's source, for a session whose profile is `userData`. */
export function bootstrapScript(userData: string, { main, unthrottled = true, prelude = [] }: Bootstrap): string {
	return [
		`import { app, BrowserWindow } from "electron";`,
		// A profile of its own, set before the app's main runs, so each journey starts clean.
		`app.setPath("userData", ${JSON.stringify(userData)});`,
		// Stay out of the user's way: no Dock icon, and windows open without taking focus or the front.
		`if (process.platform === "darwin") app.setActivationPolicy("accessory");`,
		`BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive;`,
		...(unthrottled
			? [
					`for (const name of ["disable-renderer-backgrounding", "disable-backgrounding-occluded-windows", "disable-background-timer-throttling"]) app.commandLine.appendSwitch(name);`,
					`app.on("browser-window-created", (_event, window) => window.webContents.setBackgroundThrottling(false));`,
				]
			: []),
		...prelude,
		// As a URL: import() reads a Windows path (D:\…) as a URL with a "d:" scheme.
		`await import(${JSON.stringify(isAbsolute(main) ? pathToFileURL(main).href : main)});`,
	].join("\n");
}
