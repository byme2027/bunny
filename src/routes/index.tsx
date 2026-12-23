import { createFileRoute } from "@tanstack/react-router";
import { MazeView } from "@/game/MazeView";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return <MazeView />;
}
