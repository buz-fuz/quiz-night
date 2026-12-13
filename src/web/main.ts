import { mount } from "svelte";
import App from "./App.svelte";
import "./app.css";
import { applyEarly } from "./lib/scheme.svelte";
import { applyThemeEarly } from "./lib/theme.svelte";

applyEarly(location.pathname);
applyThemeEarly(location.pathname);

mount(App, { target: document.getElementById("app")! });
