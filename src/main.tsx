import './index.css'

import {createRoot} from 'react-dom/client'

import {App} from '@/app'
import {keepInstallOffer} from '@/pwa/install-offer'
import {registerServiceWorker} from '@/pwa/registration'

keepInstallOffer()
createRoot(document.getElementById('root')!).render(<App />)
registerServiceWorker()
