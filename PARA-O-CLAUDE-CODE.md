# Guia para continuar no PC (para o Claude Code que corre no Windows)

Este repositório é um fork do [tug](https://github.com/Davenee12/tug) (iPhone ↔ Windows por Bluetooth), ramo `pt-codes-auto-fill`. Foi preparado num Mac, sem Windows, sem iPhone emparelhado e sem Outlook. A lógica está testada; nada do que depende do Windows foi experimentado. O teu trabalho é instalar, verificar no PC real e acabar a parte do Outlook.

## Objetivo

Quem usa este PC tem um iPhone e quer o que um Mac faz: chega um código por SMS (ou por email) e o site onde está a entrar recebe-o, preenchido ou sugerido junto à caixa, sem copiar à mão. Os códigos são sobretudo de bancos portugueses, por isso nada pode sair do PC.

## O que já está feito

| Parte | Onde | Estado |
|---|---|---|
| Deteção de códigos: SMS só com o número, palavras de bancos em português, escolha do número junto à palavra-chave quando há vários | `src/lib/codes.ts`, `src-tauri/src/codes.rs`, casos em `src/lib/codes.cases.json` | 76 casos passam em TypeScript e Rust; passou também no Windows do GitHub Actions |
| Código no assunto de um email (notificação do iPhone) | `findNotificationCode` / `notification_text` | Testado |
| Extensão: vigia a caixa de código, preenche se o cursor lá estiver, senão sugere | `extension/content/watch.js`, `extension/service-worker.js` | 10 páginas de exemplo passam (`extension/test/watch.html`); nunca falou com o tug real |
| Sem atualizações oficiais | `pubkey` vazio em `src-tauri/tauri.conf.json` | Por confirmar na aplicação instalada |
| Leitor do Outlook | `outlook-host/` | Só o protocolo foi testado (com PowerShell 7 num Mac). A leitura do Outlook por COM nunca correu. Ainda não está ligado à extensão |

## Ordem sugerida

1. **Instalar o tug deste fork.** Se este guia veio num ZIP, o instalador está na pasta `instalador/` ao lado desta (`tug-0.5.25-setup.exe`; confirma com `SHA256SUMS.txt`). Caso contrário: GitHub › Actions › execução "release" mais recente do ramo › Artifacts › `tug-0.5.25-unsigned`. Não está assinado: o SmartScreen avisa ("Mais informações" › "Executar mesmo assim"). Se o Smart App Control o bloquear, não o desligues por iniciativa própria; explica a situação à pessoa e deixa-a decidir. Esse instalador foi compilado no commit `c80ff25`; os commits seguintes só acrescentaram este guia e `outlook-host/`, que não entram na aplicação.
2. **Emparelhar o iPhone** seguindo o painel "Connect your iPhone" do tug. Fechar o Phone Link antes (disputam a ligação Bluetooth). No iPhone: Definições › Bluetooth › ⓘ junto ao PC › ligar as três opções; e Definições › Notificações › Mensagens › Mostrar pré-visualizações › Sempre.
3. **Confirmar um SMS real.** O código tem de aparecer no tug com "Copy code". Se não aparecer, guarda o texto do SMS (com os dígitos trocados) e acrescenta-o a `codes.cases.json` antes de mexer nas regras.
4. **Carregar a extensão.** No tug: Settings › Developer tools › ligar "Let AI tools use tug" e "Verification codes". No Chrome/Edge: `chrome://extensions` › modo de programador › "Carregar expandida" › pasta `extension`. Não alterar a linha `"key"` do manifesto: fixa o ID `fdlhifdliipbdojnokcjdomknldbejbg`, o único que o tug aceita.
5. **Verificar a ligação:** `powershell -ExecutionPolicy Bypass -File extension\test\host-check.ps1`, e a página de opções da extensão ("Check connection").
6. **Testar a vigia** numa página com uma caixa de código (por exemplo `extension/test/watch.html` servida por http, e depois um site real): cursor na caixa, pedir o SMS, ver o código entrar.
7. **Outlook** (secção seguinte).

## Outlook: o que falta

O PC tem o Outlook clássico (2016 ou 2019) com uma conta Exchange / Microsoft 365 (ficheiro OST). O pedido: quando o código chega por email, a extensão sugere-o ou preenche-o da mesma forma que um SMS.

### O que existe em `outlook-host/`

- `host.ps1`: anfitrião de "native messaging". Recebe `{ "id", "call": "recent", "since_ms" }` e responde com os emails chegados desde então (remetente, assunto, primeiras 600 letras, hora), lidos por COM do Outlook que já estiver aberto (`GetActiveObject`), Caixa de Entrada e Lixo de todas as contas. Nunca arranca o Outlook, nunca escreve nada, nunca devolve emails com mais de 10 minutos.
- `host.cmd`: o que o browser executa (Windows PowerShell 5.1).
- `install.ps1` / `uninstall.ps1`: registam o anfitrião `dev.tug.outlook_codes` para o Chrome e o Edge (só o utilizador atual, sem administrador).

### Proposta para ligar à extensão

1. `extension/lib/codes.js`: a mesma função `findCode` de `src/lib/codes.ts` em JavaScript simples, com um teste que a corre contra `codes.cases.json` (para nunca divergir).
2. `extension/lib/outlook.js`: abre uma ligação (`chrome.runtime.connectNative("dev.tug.outlook_codes")`) que fica aberta enquanto houver uma vigia, pede `recent` com o `since` da vigia, e aplica `findCode` ao assunto e depois ao texto. Se o anfitrião não estiver instalado, desiste em silêncio durante uns minutos.
3. `service-worker.js` › `watchPoll`: perguntar às duas fontes (tug e Outlook) e devolver o código mais recente; só devolver um erro definitivo quando nenhuma das duas está disponível. `watchFill` deve preencher o código que foi oferecido (guardá-lo em `chrome.storage.session`), em vez de voltar a pedir ao tug.
4. `content/watch.js`: enviar `since` no pedido `tug-watch-poll`.
5. Opções: um interruptor "Procurar também no Outlook deste PC".

### O que pode correr mal, e vale a pena investigar primeiro

- **Aviso de segurança do Outlook** ("Um programa está a tentar aceder…") ao ler `Body` ou `SenderName` por COM. Costuma não aparecer com um antivírus atualizado e reconhecido pelo Windows. Se aparecer, não desligues a proteção nem mexas no registo sem autorização expressa; alternativas: usar só o assunto, ou um suplemento do Outlook.
- **Outlook e browser com privilégios diferentes** (um como administrador, outro não): `GetActiveObject` falha.
- **Lentidão** de `Items.Sort` numa caixa grande: medir; alternativa `Items.Restrict` ou o evento `NewMailEx`.
- **"Novo Outlook"** (a aplicação nova da Microsoft) não tem COM. Confirma que é mesmo o clássico.

### Alternativas a pesar antes de adotar a proposta

- **Suplemento VSTO/COM ou macro VBA** dentro do Outlook, com o evento de correio novo: reação imediata, mas instalação e segurança de macros mais delicadas.
- **Microsoft Graph** (a conta é Microsoft 365): funciona com o Outlook fechado, mas exige registar uma aplicação no Entra ID, consentimento e guardar tokens; o correio passa a ser lido pela nuvem. Só se o COM não servir.
- **Ferramentas que já existam neste PC** (conectores, MCP de Microsoft 365, etc.): se já houver acesso autorizado ao correio, pode ser mais simples reaproveitá-lo.

Escolhe com a pessoa; não assumas.

## Regras

- Os códigos e o correio não saem do PC. Nada de serviços de terceiros, registos com códigos, nem telemetria.
- Qualquer alteração a definições de segurança (Smart App Control, antivírus, segurança de macros, registo fora de `HKCU\Software\...\NativeMessagingHosts`) só com autorização expressa de quem usa o PC.
- Antes de mudar as regras de deteção, acrescenta o caso a `codes.cases.json`; as duas implementações (TS e Rust) têm de continuar iguais.
- Verificação completa: `npm run check` (precisa de Node 22, Rust e Visual Studio Build Tools com C++). Instalador: `npm run build:release`.

## Limitações conhecidas

- Caixas de código mascaradas (tipo palavra-passe) não são detetadas sozinhas; funciona o clique direito "Fill code from iPhone".
- Um SMS de qualquer remetente que seja só um número de 4 a 8 dígitos é tratado como código.
- A extensão pede acesso a todos os sites para detetar as caixas de código.
- A versão mostrada é 0.5.25, igual à oficial.
