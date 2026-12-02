const $ = (id) => document.getElementById(id);
const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const nomeUnidade = { REC: 'Recife Centro', OLI: 'Olinda' };
const instrucoes = {
  WEB: 'Selecione a loja onde vai retirar o pedido.',
  APP: 'Escolha os itens no celular e guarde o código de retirada.',
  TOTEM: 'Peça na unidade Recife Centro e guarde o código de retirada.',
  BALCAO: 'Registre o pedido na unidade Recife Centro e informe o código ao cliente.',
  PICKUP: 'Use o código que você recebeu após a confirmação do pedido.',
};
let itens = [];
let tentativa;
let consultaCardapio = 0;
let carregandoCardapio = false;
let enviando = false;

function mostrar(mensagem, { erro = false, codigo } = {}) {
  $('resultado').textContent = mensagem;
  $('resultado').classList.toggle('erro', erro);
  if (codigo) {
    const linha = document.createElement('p');
    linha.textContent = 'Código de retirada ';
    const token = document.createElement('span');
    token.className = 'codigo';
    token.textContent = codigo;
    linha.append(token);
    $('resultado').append(linha);
  }
}

async function api(rota, dados, chave) {
  const headers = { 'Content-Type': 'application/json' };
  if (chave) headers['Idempotency-Key'] = chave;
  const opcoes = dados ? { method: 'POST', headers, body: JSON.stringify(dados) } : {};
  const resposta = await fetch(rota, opcoes);
  return { status: resposta.status, dados: await resposta.json() };
}

function atualizarEstoque() {
  const item = itens.find(({ id }) => id === $('produto').value);
  const quantidade = $('quantidade').valueAsNumber;
  const quantidadeValida = Number.isInteger(quantidade) && quantidade >= 1 && quantidade <= 5;
  const preco = item ? `${item.disponivel} em estoque · ${moeda.format(item.preco / 100)} por unidade` : '';
  const total = item && quantidadeValida ? ` · Total ${moeda.format(item.preco * quantidade / 100)}` : '';
  $('estoque').textContent = preco + total;
  $('enviar').disabled = enviando || carregandoCardapio
    || (!tentativa?.pendente && (!item || !quantidadeValida || item.disponivel < quantidade));
}

async function carregarCardapio() {
  const consulta = ++consultaCardapio;
  const anterior = $('produto').value;
  carregandoCardapio = true;
  $('enviar').disabled = true;
  try {
    const { status, dados } = await api(`/api/cardapio?unidade=${$('unidade').value}`);
    if (consulta !== consultaCardapio) return;
    if (status !== 200) throw new Error(dados.mensagem);
    itens = dados.itens;
    $('produto').replaceChildren(...itens.map((item) => {
      const opcao = new Option(`${item.nome}${item.disponivel ? '' : ' (indisponível)'}`, item.id);
      opcao.disabled = item.disponivel === 0;
      return opcao;
    }));
    if (itens.some(({ id, disponivel }) => id === anterior && disponivel)) $('produto').value = anterior;
  } catch {
    if (consulta !== consultaCardapio) return;
    itens = [];
    $('produto').replaceChildren();
    mostrar('Não foi possível carregar o cardápio. Alterne a unidade ou recarregue a página.', { erro: true });
  }
  carregandoCardapio = false;
  atualizarEstoque();
}

function bloquearCampos() {
  const bloqueado = enviando || Boolean(tentativa?.pendente);
  for (const id of ['canal', 'produto', 'quantidade', 'simulacao']) $(id).disabled = bloqueado;
  $('unidade').disabled = bloqueado || ['TOTEM', 'BALCAO'].includes($('canal').value);
  $('enviar').textContent = tentativa?.pendente ? 'Consultar pagamento' : 'Confirmar pedido';
  atualizarEstoque();
}

async function trocarCanal() {
  const canal = $('canal').value;
  $('pedido').hidden = canal === 'PICKUP';
  $('retirada').hidden = canal !== 'PICKUP';
  $('instrucao').textContent = instrucoes[canal];
  mostrar('');
  if (['TOTEM', 'BALCAO'].includes(canal)) $('unidade').value = 'REC';
  bloquearCampos();
  if (canal !== 'PICKUP') await carregarCardapio();
}

$('canal').addEventListener('change', trocarCanal);
$('unidade').addEventListener('change', () => { mostrar(''); carregarCardapio(); });
$('produto').addEventListener('change', atualizarEstoque);
$('quantidade').addEventListener('input', atualizarEstoque);

$('pedido').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  if (enviando) return;
  if (!tentativa) {
    const entrada = { unidade: $('unidade').value, canal: $('canal').value, produto: $('produto').value,
      quantidade: $('quantidade').valueAsNumber, simulacao: $('simulacao').value };
    tentativa = { entrada, chave: crypto.randomUUID(), pendente: false };
  }
  enviando = true;
  bloquearCampos();
  try {
    const { status, dados } = await api('/api/pedidos', tentativa.entrada, tentativa.chave);
    mostrar(dados.mensagem, { erro: status >= 400, codigo: dados.codigoRetirada });
    tentativa.pendente = status === 202 || status >= 500;
    if (!tentativa.pendente) tentativa = undefined;
  } catch {
    tentativa.pendente = true;
    mostrar('Conexão interrompida. Consulte o pagamento para recuperar a mesma tentativa.', { erro: true });
  } finally {
    enviando = false;
    bloquearCampos();
    if (!tentativa) await carregarCardapio();
  }
});

$('retirada').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  try {
    const { status, dados } = await api('/api/retiradas', { codigo: $('codigo').value });
    const situacao = dados.status === 'RETIRADO' ? 'Pedido retirado' : 'Pedido confirmado para retirada';
    mostrar(status === 200 ? `${situacao} · ${nomeUnidade[dados.unidade]}.` : dados.mensagem,
      { erro: status !== 200 });
  } catch {
    mostrar('Não foi possível consultar a retirada. Tente novamente.', { erro: true });
  }
});

function atualizarPreferencia() {
  const autorizado = localStorage.getItem('ofertas') === 'aceito';
  $('ofertas').checked = autorizado;
  $('revogar').disabled = !autorizado;
  $('preferencia').textContent = autorizado ? 'Ofertas autorizadas neste navegador.' : 'Ofertas desativadas.';
}

$('ofertas').addEventListener('change', () => {
  if ($('ofertas').checked) localStorage.setItem('ofertas', 'aceito');
  else localStorage.removeItem('ofertas');
  atualizarPreferencia();
});
$('revogar').addEventListener('click', () => {
  localStorage.removeItem('ofertas');
  atualizarPreferencia();
});

atualizarPreferencia();
await trocarCanal();
