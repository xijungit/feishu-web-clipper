// Popup 渲染入口
import { render } from 'preact';
import '../../styles/app.css';
import { PopupApp } from './App.js';

const root = document.getElementById('app');
if (root) {
  render(<PopupApp />, root);
}
