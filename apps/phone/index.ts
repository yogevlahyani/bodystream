import { registerRootComponent } from 'expo';
import App from './App';
import { defineTasks } from './src/tracking';

defineTasks();
registerRootComponent(App);
