# tug: versão com códigos em português e preenchimento automático

Ramo `pt-codes-auto-fill`, a partir do tug 0.5.25 (commit `f6d86f0`). Duas alterações independentes.

## 1. Extensão do Chrome e Edge (não precisa de compilar)

A pasta `extension/` é a extensão. Funciona com o tug oficial instalado.

1. No tug: Settings › Developer tools › ligar **Let AI tools use tug** e **Verification codes**.
2. No browser: `chrome://extensions` (ou `edge://extensions`) › Modo de programador › **Carregar expandida** › escolher a pasta `extension`.
3. Nas opções da extensão, "When a code arrives" escolhe entre preencher, sugerir sempre, ou desligado.

O que faz: enquanto a página mostra uma caixa de código, pergunta ao tug de 3 em 3 segundos se chegou um código novo. Com o cursor na caixa, preenche. Sem o cursor, mostra o botão "Fill 002 324" junto à caixa.

Não mude a linha `"key"` do `manifest.json`: é ela que mantém o identificador que o tug aceita.

## 2. Deteção de códigos (precisa de compilar o tug)

Ficheiros: `src/lib/codes.ts`, `src-tauri/src/codes.rs`, `src/lib/codes.cases.json`.

- SMS que é só o número ("04839").
- Palavras de bancos: autenticação, autorizar, autorização, chave, validar, palavra-passe, authorise.
- Vários números na mensagem: escolhe o que está junto à palavra-chave; ignora "****1234" e montantes ("1250 EUR").

Compilar no Windows (Node 22, Rust, Visual Studio Build Tools com C++):

```
npm install
npm run build:release
```

O instalador fica em `src-tauri/target/release/bundle/nsis/`.

Atualizações: esta versão não procura atualizações do tug oficial (a chave de atualizações está vazia em `src-tauri/tauri.conf.json`), para a deteção alterada não ser substituída. Para atualizar, junta-se o tug oficial a este ramo e compila-se de novo.

Códigos por email: numa notificação de uma app de correio do iPhone, o código também é procurado no assunto.

## Testes feitos

- Deteção: 76 casos (49 originais + 27 novos), iguais em TypeScript e Rust.
- Os 1451 testes de interface do projeto e a verificação de tipos.
- Extensão: 10 páginas de exemplo em `extension/test/watch.html`, e os 21 testes originais.
- Não testado: a aplicação a correr no Windows, nem a extensão a falar com o tug real.
