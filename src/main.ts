import "./style.css";
import { startApp } from "./app";

const canvas = document.querySelector<HTMLCanvasElement>("#canvas");
if (!canvas) throw new Error("Missing #canvas");

const params = new URLSearchParams(location.search);
if (params.has("bench")) {
  // Loaded on demand so the benchmark adds nothing to normal start-up.
  void import("./bench").then(m => m.runBench(canvas, params));
} else {
  startApp(canvas, params);
}
