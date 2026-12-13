import { mount } from "svelte";
import App from "./App.svelte";
import "./app.css";
import { applyEarly } from "./lib/scheme.svelte";

applyEarly(location.pathname);

mount(App, { target: document.getElementById("app")! });
