import { BrowserRouter, Routes, Route } from "react-router-dom";
import Layout from "./components/Layout.jsx";
import HomeScreen from "./screens/HomeScreen.jsx";
import PlayersScreen from "./screens/PlayersScreen.jsx";
import MatchupsScreen from "./screens/MatchupsScreen.jsx";
import VenuesScreen from "./screens/VenuesScreen.jsx";
import DynamicsScreen from "./screens/DynamicsScreen.jsx";
import LiveScreen from "./screens/LiveScreen.jsx";

export default function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<HomeScreen />} />
          <Route path="players" element={<PlayersScreen />} />
          <Route path="matchups" element={<MatchupsScreen />} />
          <Route path="venues" element={<VenuesScreen />} />
          <Route path="dynamics" element={<DynamicsScreen />} />
          <Route path="live" element={<LiveScreen />} />
          <Route path="*" element={<HomeScreen />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
