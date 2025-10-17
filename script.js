// Importações do Firebase (Utilizando Módulos ES6)
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { getAuth, signInAnonymously, signInWithCustomToken } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { 
    getFirestore, 
    collection, 
    addDoc, 
    query, 
    where, 
    getDocs,
    Timestamp,
    setLogLevel 
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

// Global Variables provided by the Canvas Environment (MANDATORY USE)
const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : null;
const initialAuthToken = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : null;

// Elementos DOM
const statusMessage = document.getElementById('status-message');
const userIdSpan = document.getElementById('user-id');
const newSignatureCanvas = document.getElementById('newSignatureCanvas');
const comparisonSignatureCanvas = document.getElementById('comparisonSignatureCanvas');
const referenceSignatureDisplay = document.getElementById('referenceSignatureDisplay');
const nameInputSave = document.getElementById('name-input-save');
const nameInputValidate = document.getElementById('name-input-validate');
const saveBtn = document.getElementById('save-btn');
const loadBtn = document.getElementById('load-btn');
const clearSaveCanvasBtn = document.getElementById('clear-save-canvas-btn');
const clearComparisonCanvasBtn = document.getElementById('clear-comparison-canvas-btn');
const validationStatus = document.getElementById('validation-status');

// Contextos do Canvas
let newSignatureCtx, comparisonCtx;

// Estado do Firebase
let db, auth, userId;

// ------------------------------------------
// FUNÇÕES DE UTILIDADE E UI
// ------------------------------------------

/**
 * Exibe uma mensagem de status temporária para o usuário.
 * @param {string} message - A mensagem a ser exibida.
 * @param {string} type - O tipo da mensagem ('success', 'error', 'info').
 */
function showStatus(message, type = 'info') {
    statusMessage.textContent = message;
    statusMessage.classList.remove('hidden', 'opacity-0', 'bg-red-100', 'text-red-700', 'bg-green-100', 'text-green-700', 'bg-blue-100', 'text-blue-700');
    statusMessage.classList.add('opacity-100');

    if (type === 'success') {
        statusMessage.classList.add('bg-green-100', 'text-green-700');
    } else if (type === 'error') {
        statusMessage.classList.add('bg-red-100', 'text-red-700');
    } else {
        statusMessage.classList.add('bg-blue-100', 'text-blue-700');
    }

    setTimeout(() => {
        statusMessage.classList.remove('opacity-100');
        statusMessage.classList.add('opacity-0');
        setTimeout(() => statusMessage.classList.add('hidden'), 300);
    }, 5000);
}

/**
 * Lida com o desenho no canvas (para mouse e toque).
 * @param {HTMLCanvasElement} canvas - O elemento canvas.
 * @param {CanvasRenderingContext2D} ctx - O contexto de desenho 2D.
 * @param {boolean} reinit - Se deve redefinir as propriedades de estilo (usado no resize).
 */
function setupCanvasDrawing(canvas, ctx, reinit = true) {
    let drawing = false;

    if (reinit) {
        // Ajusta o tamanho do canvas para a resolução real
        const rect = canvas.getBoundingClientRect();
        canvas.width = rect.width;
        canvas.height = rect.height;

        // Estilos de desenho (precisam ser redefinidos após mudança de dimensão)
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.strokeStyle = '#000';
    }
    
    // Funções de coordenadas
    const getCoords = (event) => {
        const canvasRect = canvas.getBoundingClientRect();
        if (event.touches && event.touches.length > 0) {
            return { 
                x: event.touches[0].clientX - canvasRect.left, 
                y: event.touches[0].clientY - canvasRect.top 
            };
        }
        return { 
            x: event.clientX - canvasRect.left, 
            y: event.clientY - canvasRect.top 
        };
    };
    
    const startDrawing = (event) => {
        event.preventDefault(); // Impede o scroll ou zoom
        drawing = true;
        const { x, y } = getCoords(event);
        ctx.beginPath();
        ctx.moveTo(x, y);
    };

    const draw = (event) => {
        if (!drawing) return;
        event.preventDefault();
        const { x, y } = getCoords(event);
        ctx.lineTo(x, y);
        ctx.stroke();
    };

    const stopDrawing = () => {
        drawing = false;
        ctx.closePath();
    };

    // Remove listeners antigos antes de adicionar novos para evitar duplicação (especialmente no resize)
    canvas.removeEventListener('mousedown', startDrawing);
    canvas.removeEventListener('mousemove', draw);
    canvas.removeEventListener('mouseup', stopDrawing);
    canvas.removeEventListener('mouseout', stopDrawing);
    canvas.removeEventListener('touchstart', startDrawing);
    canvas.removeEventListener('touchmove', draw);
    canvas.removeEventListener('touchend', stopDrawing);
    canvas.removeEventListener('touchcancel', stopDrawing);

    // Eventos do Mouse
    canvas.addEventListener('mousedown', startDrawing);
    canvas.addEventListener('mousemove', draw);
    canvas.addEventListener('mouseup', stopDrawing);
    canvas.addEventListener('mouseout', stopDrawing);

    // Eventos de Toque (Touch)
    canvas.addEventListener('touchstart', startDrawing);
    canvas.addEventListener('touchmove', draw);
    canvas.addEventListener('touchend', stopDrawing);
    canvas.addEventListener('touchcancel', stopDrawing);
}

/**
 * Converte o conteúdo do canvas para uma string Base64.
 * @param {HTMLCanvasElement} canvas - O elemento canvas.
 * @returns {string} - String Base64 da imagem.
 */
function getCanvasData(canvas) {
    // Converte o canvas para PNG Base64
    return canvas.toDataURL('image/png');
}

/**
 * Limpa o canvas.
 * @param {HTMLCanvasElement} canvas - O elemento canvas.
 */
function clearCanvas(canvas) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    // Se for o canvas de comparação, reseta o status
    if (canvas.id === 'comparisonSignatureCanvas') {
        validationStatus.textContent = 'Aguardando comparação...';
        validationStatus.classList.remove('text-green-600', 'text-red-600', 'font-extrabold');
        validationStatus.classList.add('text-yellow-600');
    }
}

/**
 * Converte o Base64 e carrega-o para um elemento img.
 * @param {string} base64Data - String Base64 da assinatura.
 * @param {HTMLImageElement} imgElement - O elemento <img> de destino.
 */
function loadSignatureToDisplay(base64Data, imgElement) {
    if (base64Data && base64Data.length > 50) {
        imgElement.src = base64Data;
        imgElement.alt = "Assinatura de referência carregada.";
    } else {
        imgElement.src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='; // Placeholder transparente
        imgElement.alt = "Nenhuma assinatura de referência encontrada.";
    }
}

// ------------------------------------------
// FIREBASE / CRUD
// ------------------------------------------

/**
 * Inicializa o Firebase e realiza a autenticação inicial.
 */
async function initializeFirebase() {
    if (!firebaseConfig) {
        console.error("Firebase config not available.");
        showStatus("Erro: Configuração do Firebase não encontrada. Não é possível conectar ao banco de dados.", 'error');
        return;
    }

    try {
        // Habilita logs para debug
        setLogLevel('Debug'); 
        
        const app = initializeApp(firebaseConfig);
        db = getFirestore(app);
        auth = getAuth(app);
        
        // Autenticação: prioriza o token customizado, caso contrário, usa anônimo
        if (initialAuthToken) {
            await signInWithCustomToken(auth, initialAuthToken);
        } else {
            await signInAnonymously(auth);
        }
        
        // O userId é crucial, garantimos que ele seja definido após a autenticação
        userId = auth.currentUser?.uid || crypto.randomUUID();
        userIdSpan.textContent = userId;

        showStatus("Conexão com Firebase estabelecida. ID do usuário carregado.", 'success');
        
    } catch (error) {
        console.error("Erro na inicialização do Firebase ou autenticação:", error);
        showStatus(`Erro de inicialização: ${error.message}`, 'error');
    }
}

/**
 * Salva uma nova assinatura no Firestore (Operação CREATE).
 */
async function saveSignature() {
    if (!db || !userId) {
        showStatus("Erro: O banco de dados não está pronto.", 'error');
        return;
    }

    const name = nameInputSave.value.trim();
    const signatureData = getCanvasData(newSignatureCanvas);

    if (!name) {
        showStatus("Por favor, digite um nome para a assinatura.", 'info');
        return;
    }
    // Verifica se o canvas tem algum conteúdo real desenhado
    if (signatureData.length < 1000) { 
        showStatus("Por favor, desenhe a assinatura no canvas antes de salvar.", 'info');
        return;
    }

    saveBtn.disabled = true;
    document.getElementById('save-btn-text').textContent = 'Salvando...';

    try {
        // Caminho da coleção privada do usuário
        const signaturesRef = collection(db, `artifacts/${appId}/users/${userId}/signatures`);

        await addDoc(signaturesRef, {
            name: name,
            signatureBase64: signatureData,
            timestamp: Timestamp.now()
        });

        showStatus(`Assinatura de "${name}" salva com sucesso!`, 'success');
        clearCanvas(newSignatureCanvas);
        nameInputSave.value = '';

    } catch (error) {
        console.error("Erro ao salvar a assinatura:", error);
        showStatus(`Erro ao salvar: ${error.message}`, 'error');
    } finally {
        saveBtn.disabled = false;
        document.getElementById('save-btn-text').textContent = 'Salvar Assinatura';
    }
}

/**
 * Busca a assinatura mais recente de um nome no Firestore (Operação READ).
 */
async function loadSignature() {
    if (!db || !userId) {
        showStatus("Erro: O banco de dados não está pronto.", 'error');
        return;
    }

    const name = nameInputValidate.value.trim();
    if (!name) {
        showStatus("Por favor, digite o nome para buscar a assinatura de referência.", 'info');
        return;
    }

    loadBtn.disabled = true;
    document.getElementById('load-btn-text').textContent = 'Buscando...';
    loadSignatureToDisplay(null, referenceSignatureDisplay); // Limpa o display
    clearCanvas(comparisonSignatureCanvas);
    validationStatus.textContent = 'Aguardando comparação...';
    validationStatus.classList.remove('text-green-600', 'text-red-600', 'font-extrabold');
    validationStatus.classList.add('text-yellow-600');


    try {
        // Caminho da coleção privada do usuário
        const signaturesRef = collection(db, `artifacts/${appId}/users/${userId}/signatures`);

        // Cria uma query para buscar a assinatura pelo nome.
        const q = query(signaturesRef, where("name", "==", name));

        const querySnapshot = await getDocs(q);

        if (querySnapshot.empty) {
            showStatus(`Nenhuma assinatura encontrada para o nome "${name}".`, 'info');
            return;
        }

        // Encontra o documento mais recente (simulação de ORDER BY no cliente)
        let latestSignature = null;
        let latestTimestamp = new Timestamp(0, 0);

        querySnapshot.forEach((doc) => {
            const data = doc.data();
            if (data.timestamp && data.timestamp.toMillis() > latestTimestamp.toMillis()) {
                latestTimestamp = data.timestamp;
                latestSignature = data;
            }
        });
        
        if (latestSignature && latestSignature.signatureBase64) {
            loadSignatureToDisplay(latestSignature.signatureBase64, referenceSignatureDisplay);
            showStatus(`Assinatura de referência para "${name}" carregada com sucesso! Desenhe no canvas ao lado para comparar.`, 'success');
        } else {
            showStatus(`Assinatura encontrada para "${name}", mas o dado Base64 está vazio.`, 'error');
        }


    } catch (error) {
        console.error("Erro ao carregar a assinatura:", error);
        showStatus(`Erro ao buscar: ${error.message}`, 'error');
    } finally {
        loadBtn.disabled = false;
        document.getElementById('load-btn-text').textContent = 'Buscar Assinatura de Referência';
    }
}

// ------------------------------------------
// INICIALIZAÇÃO E EVENTOS
// ------------------------------------------

/**
 * Garante que o canvas seja redimensionado corretamente no carregamento e no resize da janela.
 */
function handleResize() {
    // Re-inicializa o canvas, limpando e reajustando as dimensões para garantir a responsividade
    if (newSignatureCanvas && newSignatureCtx) {
        setupCanvasDrawing(newSignatureCanvas, newSignatureCtx, true);
        clearCanvas(newSignatureCanvas); // Limpa o desenho anterior após o resize
    }
    if (comparisonSignatureCanvas && comparisonCtx) {
        setupCanvasDrawing(comparisonSignatureCanvas, comparisonCtx, true);
        clearCanvas(comparisonSignatureCanvas); // Limpa o desenho anterior após o resize
    }
}

window.onload = () => {
    // 1. Inicializa o Firebase
    initializeFirebase();

    // 2. Configura os contextos do Canvas
    newSignatureCtx = newSignatureCanvas.getContext('2d');
    comparisonCtx = comparisonSignatureCanvas.getContext('2d');
    
    // 3. Configura o desenho em ambos os Canvas inicialmente e define o resize
    handleResize(); // Configuração inicial do tamanho do canvas
    
    // É importante chamar setupCanvasDrawing SEM reinit aqui, pois handleResize já fez a configuração inicial.
    // SetupCanvasDrawing foi corrigida para gerenciar seus próprios listeners.
    setupCanvasDrawing(newSignatureCanvas, newSignatureCtx, false);
    setupCanvasDrawing(comparisonSignatureCanvas, comparisonCtx, false);


    // 4. Adiciona Listeners de Eventos
    
    // Botão de Salvar
    saveBtn.addEventListener('click', saveSignature);

    // Botão de Buscar (Validar)
    loadBtn.addEventListener('click', loadSignature);

    // Botões de Limpar
    clearSaveCanvasBtn.addEventListener('click', () => clearCanvas(newSignatureCanvas));
    clearComparisonCanvasBtn.addEventListener('click', () => clearCanvas(comparisonSignatureCanvas));

    // Simulação de Validação Visual (Apenas feedback visual, não é uma validação real de IA/ML)
    comparisonSignatureCanvas.addEventListener('mouseup', handleComparison);
    comparisonSignatureCanvas.addEventListener('touchend', handleComparison);

    // Ação de redimensionamento
    window.addEventListener('resize', handleResize);
};

/**
 * Função de feedback visual após desenhar para comparação.
 */
function handleComparison() {
    // Simulação de validação. Na vida real, envolveria algoritmos complexos.
    // Aqui, apenas verificamos se há uma imagem de referência e se algo foi desenhado.
    const isReferenceLoaded = referenceSignatureDisplay.src.length > 500; 
    const isComparisonDrawn = getCanvasData(comparisonSignatureCanvas).length > 1000;

    if (isReferenceLoaded && isComparisonDrawn) {
        // Exemplo de lógica simples: 50% de chance de sucesso simulado
        const isMatch = Math.random() > 0.5; 
        validationStatus.classList.remove('text-yellow-600');
        if (isMatch) {
            validationStatus.textContent = 'Assinatura VERIFICADA (Match Simulado)!';
            validationStatus.classList.add('text-green-600', 'font-extrabold');
            validationStatus.classList.remove('text-red-600');
        } else {
            validationStatus.textContent = 'Assinatura NÃO CORRESPONDE (Diferença Visual Simulado)!';
            validationStatus.classList.add('text-red-600', 'font-extrabold');
            validationStatus.classList.remove('text-green-600');
        }
    } else if (isComparisonDrawn && !isReferenceLoaded) {
         validationStatus.textContent = 'Desenho capturado. Busque uma referência para validar!';
         validationStatus.classList.remove('text-green-600', 'text-red-600', 'font-extrabold');
         validationStatus.classList.add('text-yellow-600');
    }
}