// Options 设置页渲染入口
import { render } from 'preact';
import '../../styles/app.css';
import { OptionsApp } from './App.js';

const root = document.getElementById('app');
if (root) {
  render(<OptionsApp />, root);
}
