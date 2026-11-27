import { PlayerProvider } from './context/PlayerContext';
import { Player } from './components/Player';
import './App.scss';

export default function App() {
  return (
    <PlayerProvider>
      <Player />
    </PlayerProvider>
  );
}
