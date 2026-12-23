# DOC.OS — Auditoria Técnica, Funcional e de Persistência

**Data da auditoria:** 23 de dezembro de 2026  
**Commit observado:** `ade62917`  
**Modo:** somente leitura; nenhum arquivo de código, configuração ou dado de aplicação foi alterado.  
**Validação executada:** `npm.cmd run test -- --reporter=dot` — 2 arquivos e 25 testes aprovados.  
**Estado prévio do workspace:** `src/pages/NewProcess.tsx` e `src/phase3.css` já estavam modificados antes desta auditoria. As alterações foram preservadas.

> As referências de arquivo usam caminhos relativos à raiz do repositório e apontam para linhas observadas durante a inspeção. “Fato observado” descreve o código ou resultado efetivamente inspecionado. “Inferência” descreve comportamento esperado a partir da arquitetura, sem validação em todos os navegadores. “Recomendação” é uma sugestão de evolução, não uma alteração realizada.

## Sumário

1. [Resumo executivo](#1-resumo-executivo)
2. [Arquitetura atual](#2-arquitetura-atual)
3. [Inventário de módulos](#3-inventário-de-módulos)
4. [Matriz de funcionalidades](#4-matriz-de-funcionalidades)
5. [Fluxo de processamento documental](#5-fluxo-de-processamento-documental)
6. [Fluxo de armazenamento dos documentos gerados](#6-fluxo-de-armazenamento-dos-documentos-gerados)
7. [Funcionamento da Biblioteca de Modelos](#7-funcionamento-da-biblioteca-de-modelos)
8. [Funcionamento do Histórico](#8-funcionamento-do-histórico)
9. [Persistência e armazenamento local](#9-persistência-e-armazenamento-local)
10. [Comportamento entre dispositivos](#10-comportamento-entre-dispositivos)
11. [Segurança e privacidade](#11-segurança-e-privacidade)
12. [Capacidade e desempenho](#12-capacidade-e-desempenho)
13. [Testes existentes](#13-testes-existentes)
14. [Falhas identificadas](#14-falhas-identificadas)
15. [Funcionalidades incompletas](#15-funcionalidades-incompletas)
16. [Riscos de perda de dados](#16-riscos-de-perda-de-dados)
17. [Recomendações de correção e evolução](#17-recomendações-de-correção-e-evolução)
18. [Priorização das próximas implementações](#18-priorização-das-próximas-implementações)

## 1. Resumo executivo

O DOC.OS é uma aplicação React/TypeScript executada no navegador, com processamento documental implementado no cliente. O repositório contém leitores de planilhas, texto e DOCX, interpretação semântica determinística, mapeamento, preenchimento, auditoria, geração de lote/ZIP, scanner/OCR, exportação e persistência local de algumas configurações.

O estado persistente é mais limitado do que a interface pode sugerir. O que sobrevive ao encerramento normal do navegador é o conteúdo de `localStorage`: configurações, associações de mapeamento e metadados de execução. Arquivos importados, linhas completas, relatórios integrais, páginas do scanner, previews, documentos processados e ZIPs ficam em memória durante a sessão e não são armazenados pela aplicação para recuperação posterior.

A tela “Biblioteca de Modelos” persiste **mapeamentos**, não o arquivo contratual. Para reutilizar o mesmo contrato depois, o usuário precisa importá-lo de novo. A tela Histórico exibe metadados, não oferece re-download nem reprocessamento de arquivos antigos.

O teste automatizado disponível passou: **25 testes em 2 arquivos**. A cobertura observada concentra-se no mapeador e processador em lote. Não há testes encontrados para persistência, telas, navegação, scanner, PWA ou exportação pelo navegador. A suíte, portanto, não comprova a operação ponta a ponta de todos os módulos.

**Contagem desta auditoria:** 13 linhas de funcionalidades na matriz; 6 falhas identificadas; 7 funcionalidades incompletas. Os grupos de falhas e incompletudes são categorias de auditoria e podem se sobrepor a funcionalidades classificadas como implementadas, mas sem validação de ponta a ponta.

## 2. Arquitetura atual

### 2.1 Stack e organização

**Fatos observados:** `package.json` declara React 18, React DOM, TypeScript, Vite 6, Tailwind CSS, Vitest e bibliotecas para leitura/geração documental, PDF, ZIP, OCR e ícones. O build está definido como `tsc -b && vite build`; os testes usam `vitest run`.

| Área | Diretórios/arquivos principais | Responsabilidade observada |
|---|---|---|
| Aplicação e shell | `src/App.tsx`, `src/main.tsx` | Entrada React, navegação interna, lazy loading, registro PWA. |
| Layout | `src/components/layout/` | Sidebar, header e contexto de navegação. |
| Telas | `src/pages/` | Dashboard, processamento individual/lote, biblioteca, histórico, scanner e configurações. |
| Contratos de dados | `src/core/types/` | Tipos de leitor, mapeamento, auditoria, histórico e documento. |
| Leitura | `src/core/readers/` | Planilhas, fontes TXT/PDF, templates TXT/RTF e DOCX. |
| Interpretação | `src/core/catalog/`, `src/core/profile/`, `src/core/mapper/` | Vocabulário, perfil e regras de correspondência. |
| Execução | `src/core/engine/`, `src/core/audit/` | Preenchimento, lote e relatórios de auditoria. |
| Persistência | `src/core/storage/` | Mapeamentos, histórico e preferências em `localStorage`. |
| Exportação | `src/core/export/` | Nome de saída e PDF visual da prévia. |
| Digitalizador | `src/core/scanner/` | Canvas, integridade, PDF de imagens e OCR. |
| Testes | `src/core/__tests__/` | Testes unitários do mapeador e lote. |

### 2.2 Navegação e estado da aplicação

`src/App.tsx` mantém uma união local de páginas e estado React (`page`), sem biblioteca de roteamento. O `navigate` mantém uma pilha interna de páginas anteriores e atualiza a tela. `visitedPages` mantém telas visitadas montadas e as oculta por atributo `hidden`, preservando estado durante a sessão; o scanner é retirado dessa lista ao sair. O handler `navigateFromSidebar` navega e recolhe a sidebar. Evidência: [`src/App.tsx`](src/App.tsx#L17-L59).

**Consequência:** o módulo atual não é uma URL dedicada, e o histórico de navegação não é necessariamente o histórico do navegador. Acesso direto a um módulo por URL, deep links e restauração de rota após recarregar não foram encontrados.

### 2.3 Bibliotecas relevantes

O manifesto declara, entre outras: `xlsx`, `papaparse`, `pizzip`, `docxtemplater`, `docx-preview`, `jspdf`, `html2canvas`, `jszip`, `pdf-lib`, `pdfjs-dist`, `tesseract.js`, pacote de idioma português, `vite-plugin-pwa` e `lucide-react`. A presença de uma dependência não foi tratada como evidência suficiente de que todo formato ou recurso da biblioteca esteja suportado pelo DOC.OS.

### 2.4 Rede e PWA

Uma busca no código de `src/` por `fetch`, `XMLHttpRequest`, `sendBeacon`, URLs HTTP e armazenamento externo não localizou chamadas da aplicação para APIs/servidores externos. O OCR configura worker, core e idioma por caminhos locais e o Vite PWA lista esses assets para precache. Evidências: [`src/core/scanner/ocrEngine.ts`](src/core/scanner/ocrEngine.ts#L10-L19), [`vite.config.ts`](vite.config.ts#L6-L18) e [`src/main.tsx`](src/main.tsx#L3-L11).

Isso sustenta processamento local para os caminhos inspecionados. Não substitui teste de tráfego em navegador, inspeção de todas as dependências transitivas nem análise do servidor que entrega a aplicação. A primeira instalação/carregamento requer que a aplicação e seus assets estejam acessíveis; a configuração de cache não armazena arquivos pessoais do usuário.

## 3. Inventário de módulos

| Módulo | Implementação observada | Integrações principais |
|---|---|---|
| Visão Geral | Indicadores visuais e atalhos para fluxos. | Navegação interna de `App.tsx`. |
| Novo Documento | Leitura de fonte e template, mapeamento, seleção de linha, processamento, auditoria, preview e exportação. | Readers, mapper, filler, audit, PDF exporter, history e mapping storage. |
| Documentos em Lote | Importação, seleção de registros, execução por linha, inspeção de resultado, download de item e ZIP. | Mesmo motor de interpretação/preenchimento/auditoria, `batchProcessor`, history, settings e JSZip. |
| Biblioteca | Lista, duplica e exclui registros de mapeamento local. | `mappingStorage`. |
| Histórico | Lista metadados e permite limpeza coletiva. | `historyStorage`. |
| Digitalizador | Importa/captura imagens, reordena, gira, filtra, recorta por área, verifica indícios, gera PDF e OCR. | Camera API, Canvas, `pdf-lib`, Tesseract, history. |
| Configurações | Limiar, padrão de nome, opção de relatório no ZIP, cálculo aproximado de `localStorage` e ação de limpeza. | `settingsStorage`, `mappingStorage`, `historyStorage`. |

## 4. Matriz de funcionalidades

### 4.1 Critérios de classificação

- **FUNCIONAL E VALIDADA:** implementação real com evidência de execução, incluindo teste observado quando aplicável.
- **IMPLEMENTADA, NÃO VALIDADA:** lógica/código existe, mas não houve validação de execução suficiente do fluxo completo.
- **PARCIALMENTE IMPLEMENTADA:** há parte funcional, mas requisito adjacente importante não existe ou está incompleto.
- **SOMENTE INTERFACE:** há apresentação visual sem mecanismo real correspondente.
- **NÃO IMPLEMENTADA:** não encontrada no escopo inspecionado.
- **COM FALHAS:** comportamento com deficiência ou risco concreto identificado.

### 4.2 Matriz (13 funcionalidades auditadas)

| # | Módulo / funcionalidade | Classificação | Arquivos e evidências | Limitações, riscos e dependências |
|---:|---|---|---|---|
| 1 | Visão Geral: atalhos e navegação | IMPLEMENTADA, NÃO VALIDADA | `src/pages/Dashboard.tsx`; destinos em [`src/App.tsx`](src/App.tsx#L59-L69). | Indicadores não foram testados em UI nem comparados com armazenamento em execução. |
| 2 | Novo Documento: importação/leitura de fontes e templates | FUNCIONAL E VALIDADA parcialmente | [`spreadsheetReader.ts`](src/core/readers/spreadsheetReader.ts#L74-L109), [`textSourceReader.ts`](src/core/readers/textSourceReader.ts#L52-L69), [`textTemplateReader.ts`](src/core/readers/textTemplateReader.ts#L8-L45), `docxReader.ts`. | Testes não cobrem todos os arquivos reais/formatos através da tela. PDF requer camada selecionável; DOC binário é recusado. |
| 3 | Novo Documento: interpretação, mapeamento e proteção | FUNCIONAL E VALIDADA parcialmente | [`fieldMapper.ts`](src/core/mapper/fieldMapper.ts#L149-L265); `fieldMapper.test.ts`. | Regras determinísticas dependem dos conceitos/escopos implementados; não há validação exaustiva em contratos arbitrários reais. |
| 4 | Novo Documento: preenchimento e auditoria | FUNCIONAL E VALIDADA parcialmente | [`docxFiller.ts`](src/core/engine/docxFiller.ts#L118-L131), [`auditEngine.ts`](src/core/audit/auditEngine.ts#L79-L179), [`NewProcess.tsx`](src/pages/NewProcess.tsx#L136-L157). | Motores têm cobertura parcial; a sequência UI-preview-confirmar não tem teste de integração. |
| 5 | Novo Documento: preview e exportação | IMPLEMENTADA, NÃO VALIDADA ponta a ponta | [`NewProcess.tsx`](src/pages/NewProcess.tsx#L161-L200), `DocumentPreview.tsx`, `pdfExporter.ts`. | PDF vem da renderização visual e pode ser rasterizado; clique/download em diferentes browsers não foi automatizado. |
| 6 | Lote: processamento isolado e auditoria por registro | FUNCIONAL E VALIDADA parcialmente | [`batchProcessor.ts`](src/core/engine/batchProcessor.ts#L44-L78), [`batchProcessor.test.ts`](src/core/__tests__/batchProcessor.test.ts#L18-L45). | Sem teste de estresse, browser UI ou lote de grande dimensão. |
| 7 | Lote: ZIP, resumo e download | IMPLEMENTADA, NÃO VALIDADA | [`batchProcessor.ts`](src/core/engine/batchProcessor.ts#L80-L85), [`BatchProcess.tsx`](src/pages/BatchProcess.tsx#L101-L130). | ZIP e docs só existem em memória antes do download; sem re-download posterior. |
| 8 | Biblioteca: persistir/duplicar/excluir mapeamentos | FUNCIONAL E VALIDADA parcialmente | [`mappingStorage.ts`](src/core/storage/mappingStorage.ts#L1-L43), `Library.tsx`. | Não persiste contrato nem há testes de storage/UI. |
| 9 | Biblioteca: guardar/importar/transferir modelos DOCX | NÃO IMPLEMENTADA | Não foi encontrado storage de bytes de template nem importação/exportação de biblioteca. | Usuário tem de reimportar o contrato; sem backup, versionamento ou portabilidade. |
| 10 | Histórico: registrar e limpar metadados | FUNCIONAL E VALIDADA parcialmente | [`historyStorage.ts`](src/core/storage/historyStorage.ts#L1-L45), `History.tsx`, handlers em páginas. | Sem teste de persistência; sem exclusão individual, detalhamento de auditoria ou recuperação de artefatos. |
| 11 | Digitalizador: câmera, imagem, integridade, PDF e OCR | IMPLEMENTADA, NÃO VALIDADA | [`Scanner.tsx`](src/pages/Scanner.tsx#L14-L135), `src/core/scanner/`. | Sem testes automatizados identificados nem teste real em dispositivos. Não há correção de perspectiva. |
| 12 | Configurações e gestão local | COM FALHAS | [`settingsStorage.ts`](src/core/storage/settingsStorage.ts#L1-L27), [`Settings.tsx`](src/pages/Settings.tsx#L8-L40). | A ação chama `localStorage.clear()`, abrangendo toda a origem; cálculo do espaço é aproximado. |
| 13 | PWA instalável/offline | IMPLEMENTADA, NÃO VALIDADA | [`vite.config.ts`](vite.config.ts#L6-L19), [`main.tsx`](src/main.tsx#L3-L11). | Não foi testada instalação, atualização, cache offline ou abertura após desinstalação em dispositivos reais. |

## 5. Fluxo de processamento documental

### 5.1 Individual

1. O usuário seleciona os arquivos na tela. O objeto `File` permanece acessível ao componente; o leitor transforma bytes em estruturas em memória.
2. A leitura de planilha aceita XLSX/XLS/ODS/CSV; a leitura textual aceita TXT/PDF textual; a leitura de template aceita DOCX/TXT/RTF simples. A extensão `.doc` binária é recusada.
3. A interpretação produz anchors, campos candidatos, conceitos e estados de decisão. O usuário pode revisar/editar mapeamentos e salvar associações.
4. `processAndAudit` obtém `document.file.arrayBuffer()`, chama `fillInterpretedDocument` e `createInterpretationAudit`, armazena o `Blob` retornado no estado de tela e prepara a prévia/nome. Ver [`NewProcess.tsx`](src/pages/NewProcess.tsx#L136-L157).
5. A autorização consciente da auditoria controla exportações quando há pendências/alertas; a prévia é componente de UI, não persistência.
6. DOCX/TXT/RTF e relatório são baixados por URL de objeto temporária. PDF é criado a partir do container renderizado. Ver [`NewProcess.tsx`](src/pages/NewProcess.tsx#L161-L200).
7. Após processamento, a aplicação cria entrada do histórico como `Pendente`; em exportações, atualiza o formato. O registro é metadado, não contém arquivo.

### 5.2 Lote

1. A planilha é lida e linhas são selecionadas na tela; a linha escolhida no índice selecionado é aplicada ao motor.
2. A tela chama `processBatch` com buffer original, documento, mapeamentos, sheets, índices e padrão de nome. O motor percorre as linhas, usa preenchimento e auditoria por item e captura falhas individuais. Ver [`batchProcessor.ts`](src/core/engine/batchProcessor.ts#L44-L78).
3. A interface mantém `BatchResult` em memória, exibe status e permite inspeção/download individual.
4. `buildBatchZip` acrescenta documentos disponíveis e opcionalmente relatório consolidado, retorna `Blob`; a tela inicia download e registra `ZIP` no histórico. Ver [`batchProcessor.ts`](src/core/engine/batchProcessor.ts#L80-L85) e [`BatchProcess.tsx`](src/pages/BatchProcess.tsx#L111-L130).
5. O processamento do lote não persiste a saída nem os itens após a sessão.

### 5.3 Scanner

O Scanner mantém originais e páginas processadas no estado React. A câmera usa `getUserMedia` quando disponível e o seletor de captura como fallback; os tracks são encerrados no botão e no cleanup do componente. A exportação monta PDF com a ordem atual e baixa-o. O OCR usa Tesseract em português por assets locais e deixa o texto revisável na tela. `Use Text as Source` cria um `File` CSV em memória e o passa à tela individual. Ver [`Scanner.tsx`](src/pages/Scanner.tsx#L31-L35), [ações do scanner](src/pages/Scanner.tsx#L61-L114) e [`ocrEngine.ts`](src/core/scanner/ocrEngine.ts#L5-L37).

## 6. Fluxo de armazenamento dos documentos gerados

| Pergunta | Constatação | Evidência/condição |
|---|---|---|
| Onde fica o documento antes do download? | Em RAM como `Blob`/buffer e em estado React da página. | `setPreviewBlob(result.blob)` no fluxo individual; `BatchResult.items[].docxBuffer` no lote. |
| Onde fica após o download? | No destino controlado pelo navegador/sistema; não dentro do armazenamento do DOC.OS. | `URL.createObjectURL`, link com `download`, revogação agendada. |
| Há cópia persistente dentro da aplicação? | Não foi encontrada. | Storage grava apenas objetos tipados como metadados/mapeamentos/configurações. |
| ZIP fica armazenado? | Não; é `Blob` gerado e baixado. | `buildBatchZip` devolve `Blob`; sem escrita em storage. |
| Documentos de lote ficam recuperáveis? | Não após sair/recarregar a sessão. | Sem bytes no histórico e sem banco de artefatos. |
| É possível baixar novamente? | Não a partir do Histórico. | A tela histórica não recebe nem carrega blobs. |
| Fechar a plataforma afeta? | Descarta buffers de RAM; arquivos já baixados continuam fora da aplicação. | Estado React e URLs temporárias. |
| Apagar arquivo afeta histórico? | Não há vínculo de arquivo para detectar a exclusão. | Histórico só registra nome e contadores/formato. |
| Apagar histórico afeta arquivo? | Não; limpeza do registro não remove arquivo do sistema. | `historyStorage.clear()` só escreve lista vazia na chave de histórico. |

Não há API própria de exportação para um diretório persistente controlado pelo DOC.OS nem File System Access API identificada. O comportamento exato do prompt/destino do download depende do navegador.

## 7. Funcionamento da Biblioteca de Modelos

`mappingStorage` persiste registros JSON na chave `docos.savedMappings.v1`. O tipo contém identificador/nome, datas, associações, cabeçalhos esperados e tags esperadas. As funções disponíveis incluem listar, carregar, salvar, duplicar, excluir e limpar (`src/core/storage/mappingStorage.ts`). A tela da biblioteca permite duplicar via `prompt`, excluir via confirmação e consultar data/número de associações (`src/pages/Library.tsx`).

| Questão | Resposta baseada no código |
|---|---|
| Como salvar contrato como modelo? | Não há salvamento do contrato. A ação “Salvar Mapeamento” guarda as associações extraídas no processamento. |
| Arquivo original é armazenado integralmente? | Não. Nenhum byte/Blob do DOCX é incluído no `SavedMapping`. |
| Pode reutilizar sem importar contrato? | Não; o mapeamento não substitui o arquivo template. |
| Precisa repetir todo o mapeamento? | Pode carregar o mapeamento salvo, sujeito à validação das tags/cabeçalhos; divergências podem exigir revisão. |
| Proteções são preservadas? | O perfil do documento é reavaliado ao importar o contrato; o objeto persistido não é cópia integral da estrutura documental. Não encontrei persistência explícita de autorização manual protegida. |
| Nova planilha com mesmo contrato? | O contrato precisa ser importado novamente; mapeamento pode ser reaplicado conforme estrutura/candidatos. |
| Independente dos documentos gerados? | Sim, porque a biblioteca guarda associações e não artefatos gerados. |
| Persiste após fechar? | Sim, no mesmo storage de origem/perfil, enquanto os dados locais não forem removidos. |
| Transferência/backup? | Não encontrado. |
| Renomear/versionar? | Duplicar e excluir existem; edição do nome existente/versionamento não foram encontrados. |

## 8. Funcionamento do Histórico

O storage `docos.executionHistory.v1` aceita registros tipados com `id`, timestamp, nome da planilha/template, total preenchido, total pendente e formato. Ele ordena por data e limita gravação às 250 entradas mais recentes (`historyStorage.ts`, método `record`). O formato começa como `Pendente` nos fluxos de processo e é atualizado após exportação. Scanner registra metadados dos downloads PDF/TXT.

Não são armazenados: arquivo original, arquivo preenchido, ZIP, relatório integral, conteúdo das linhas, CPF/RG/endereço/dados bancários. A tela lista cartões resumidos e só oferece limpeza coletiva; não há exclusão unitária, re-download, replay, retomada, importação de auditoria ou consulta de detalhe da auditoria antiga (`src/pages/History.tsx`).

Os registros sobrevivem a fechamento normal e reabertura na mesma origem/perfil por serem `localStorage`, mas não são sincronizados. Remoção dos dados do site, limpeza da aplicação ou falha de quota pode eliminá-los.

## 9. Persistência e armazenamento local

### 9.1 Inventário técnico

| Tecnologia | Encontrada? | Arquivo/uso | Formato e vida útil | Recuperação/limites |
|---|---|---|---|---|
| RAM/estado de componente | Sim | Telas individual/lote/scanner; `File`, `Blob`, arrays de linhas, relatório e preview. | Objetos JS durante a sessão; tende a desaparecer ao recarregar/encerrar. | Não há restauração depois que estado é perdido. Memória disponível varia por dispositivo. |
| `localStorage` | Sim | `mappingStorage.ts`, `historyStorage.ts`, `settingsStorage.ts`. | JSON; permanece por origem/perfil até remoção/quota/política. | Sem backup ou sincronização; erros de leitura são tratados retornando vazio/default em storages inspecionados. |
| `sessionStorage` | Não encontrado | Busca textual no código não retornou uso. | — | — |
| IndexedDB | Não encontrado | Nenhum wrapper/uso observado em `src/`. | — | — |
| OPFS | Não encontrado | Nenhum uso observado. | — | — |
| Cache Storage/service worker | Sim, para PWA | `vite-plugin-pwa`/Workbox em `vite.config.ts`; `registerSW` em `main.tsx`. | Cache de assets estáticos do site. | Não armazena documentos do usuário; comportamento real offline não foi testado. |
| File System Access API | Não encontrada | Não há chamadas `showOpenFilePicker`/`showSaveFilePicker`. | — | Downloads são delegados ao browser. |
| Banco externo/nuvem | Não encontrado no app | Sem driver/API de persistência de aplicação encontrado na busca. | — | Sem recuperação multi-device. |

### 9.2 Chaves persistidas

| Chave | Conteúdo | Observação |
|---|---|---|
| `docos.savedMappings.v1` | Nome, timestamps, associações campo–coluna, cabeçalhos e tags esperados. | Não guarda bytes do template nem valores das linhas. |
| `docos.executionHistory.v1` | Horário, nomes de arquivo, totais, formato. | Limite de 250 entradas. |
| `docos.settings.v1` | Limiar de aprovação, padrão de nome e inclusão do relatório no ZIP. | Limiar normalizado para faixa 70–95; padrão default `{column}_{template}`. |

### 9.3 Limpeza e medição

`Settings.tsx` calcula tamanho aproximado somando bytes de chaves e valores atuais de `localStorage` via `Blob`. O próprio texto da tela declara que não inclui cache PWA nem temporários em memória. A função de limpeza chama os três storages e também `localStorage.clear()`, que limpa todas as chaves do mesmo origin, inclusive chaves que não pertencem ao namespace DOC.OS. Não limpa expressamente Cache Storage, IndexedDB (não usado), downloads do sistema ou arquivos em outras origens/perfis.

## 10. Comportamento entre dispositivos

Os comportamentos abaixo são inferências de armazenamento/browser, não resultados de teste em uma matriz de dispositivos.

| Situação | Resultado esperado/inferido pela arquitetura | Limite de comprovação |
|---|---|---|
| Fechar/reabrir no mesmo perfil/origin | Dados `localStorage` tendem a continuar; dados de execução em RAM não. | Não foi feito teste real de reinício. |
| Reiniciar computador | `localStorage` normalmente persiste, sujeito à política/limpeza do browser. | Não validado por browser/OS. |
| Celular | UI tem regras responsivas e scanner usa fallback de captura; armazenamento continua local ao perfil/origin. | Nenhum teste em dispositivo físico foi realizado. |
| Outro computador/navegador/perfil | Sem transferência automática de `localStorage`; modelos/histórico/configurações não acompanham. | Não existe sincronização encontrada. |
| Navegação anônima | Storage pode ser efêmero ou eliminado ao fechar, conforme browser. | Política varia por navegador. |
| Limpar cache | Cache de assets pode ser removido; efeito sobre storage do site depende da opção e navegador. | Não validado. |
| Limpar cookies | `localStorage` não é cookie; o efeito depende da ferramenta de limpeza escolhida. | Não validado em browsers específicos. |
| Limpar dados do site | Espera-se remover storage da origem e cache relacionado. | Operação não foi executada. |
| Atualizar aplicação | Service worker está configurado para `autoUpdate`; alterações reais dependem da disponibilidade/execução do worker. | Atualização offline não testada. |
| Alterar domínio/localhost → Vercel | Nova origem; storage não é compartilhado. | Consequência das regras de same-origin. |
| Desinstalar PWA | Cache/estado associado pode ser removido conforme browser; arquivo baixado permanece externo. | Comportamento não testado por plataforma. |
| Atingir limite de storage | `localStorage.setItem` pode falhar; algumas telas capturam exceção. | Não há teste de quota ou fallback. |

## 11. Segurança e privacidade

### 11.1 Evidência de processamento local

Leitores recebem objetos `File` e usam APIs de bytes localmente; o preenchimento opera sobre buffers; scanner usa Canvas, `pdf-lib` e Tesseract local. A busca em `src/` não encontrou chamadas usuais de envio para API nem telemetria explícita. A mensagem de privacidade em Settings declara processamento local, compatível com os caminhos inspecionados.

**Limite:** esta auditoria não capturou tráfego de rede, não analisou execução interna de dependências em browser e não auditou infraestrutura de hosting. A formulação correta é “o código de aplicação inspecionado processa arquivos localmente e não contém chamadas de upload identificadas”, não uma prova universal de ausência de rede em qualquer cenário.

### 11.2 Dados sensíveis e riscos

- Conteúdo pessoal/bancário importado existe em RAM durante a execução, mas não é incluído no histórico persistente segundo os tipos e argumentos gravados.
- Mapeamentos podem revelar nomes de campos e estrutura de origem; nomes de arquivos persistidos no histórico também podem revelar contexto de trabalho.
- `localStorage` não tem criptografia implementada no app. JavaScript da mesma origem pode ler o conteúdo; um XSS da aplicação/origin seria risco para dados guardados.
- Não foram encontrados logs explícitos via `console.log`, `console.warn` ou `console.error` em `src/` na busca realizada.
- Não há criptografia local, senha de biblioteca, isolamento de perfil, expiração automática ou sincronização com controle de acesso observados.
- Leitores tratam extensões/tipos, vazio e corrupção em vários caminhos, mas não foi encontrada sandbox/antivírus dedicado para arquivos maliciosos. Bibliotecas de parsing formam superfície de ataque e precisam de atualização/revisão próprias.
- A tela principal conserva páginas visitadas montadas e ocultas para manter estado; arquivos/buffers podem permanecer em memória durante a navegação da sessão. O Scanner é removido ao sair e encerra stream no cleanup.
- A ação “Limpar Todos os Dados Locais” limpa todo `localStorage` do origin. Não é uma limpeza segura de RAM de outros componentes, cache de PWA ou arquivos já baixados.
- Os testes cobrem alguns cenários de separação semântica e linhas, mas não provam ausência universal de mistura entre execuções/abas.

### 11.3 Recursos locais versus rede

O OCR configura `workerPath: '/tesseract/worker.min.js'`, `corePath: '/tesseract-core'` e `langPath: '/tessdata'`. A configuração PWA inclui worker/core/idioma nos assets. Se esses arquivos não forem entregues/precached corretamente, OCR pode falhar; não houve teste offline real para confirmar a distribuição final desses assets.

## 12. Capacidade e desempenho

Não há limites explícitos no leitor para tamanho de arquivo ou no lote para quantidade máxima de registros. Ausência de limite não prova escalabilidade ilimitada.

| Área | Evidência | Conclusão prudente |
|---|---|---|
| Planilha | XLSX é lido de buffer e convertido em matrices/objetos, sheets e amostra. | A RAM cresce com dados de entrada e estruturas geradas; não há benchmark. |
| Lote | Loop sequencial produz `BatchItem` e mantém buffers/relatórios no resultado. | Lotes maiores elevam tempo e memória; não há limite testado. |
| DOCX | ZIP/XML é carregado e reempacotado em memória. | Documentos grandes podem pressionar RAM; sem benchmark. |
| PDF exportado da prévia | Importa `html2canvas` e `jspdf` dinamicamente, rasterizando/renderizando páginas. | Pode consumir memória proporcional às dimensões e páginas; qualidade é visual, não necessariamente texto vetorial editável. |
| Scanner/OCR | Imagens ficam como blobs original/processado; OCR reconhece página por página e termina o worker em `finally`. | Imagens de alta resolução e muitas páginas podem pesar em celulares; sem teste de estresse. |
| PWA | `maximumFileSizeToCacheInBytes: 52_000_000`. | Limite individual de precache, não limite de arquivo importado nem quota garantida. |
| URLs temporárias | Download agenda `URL.revokeObjectURL`; thumbnails revogam no cleanup. | Há liberação explícita nesses caminhos observados. |
| Storage | `localStorage` é síncrono e sujeito a quota. | Gravação pode falhar; não há backend/alternativa. |

Nenhuma estimativa de “máximo de linhas”, tamanho ou tempo é apresentada como comprovada, pois não foram executados benchmarks ou testes de estresse.

## 13. Testes existentes

### 13.1 Inventário

Foram encontrados dois arquivos:

- `src/core/__tests__/fieldMapper.test.ts`: regras do mapeador, contexto/escopo, rótulos, RG/CPF/e-mail, PIX, endereço, datas, proteção, composição e preenchimento em casos de regressão.
- `src/core/__tests__/batchProcessor.test.ts`: geração por linha, sanitização/unicidade de nomes e sinalização de itens com pendências.

Contagem observada: **25 testes totais**. Não foram encontrados arquivos de teste para storage, componentes React, navegação, preview/exportação browser, scanner/OCR/PDF ou PWA.

### 13.2 Execução

Comando executado: `npm.cmd run test -- --reporter=dot`.

```text
Test Files  2 passed (2)
Tests       25 passed (25)
Duration    834ms
Exit code   0
```

Os testes utilizam fixtures de teste em memória e não dados reais de clientes. Não foram executados testes que apagam dados persistentes. O comando de build não foi executado nesta auditoria; a suíte de teste não alterou o estado reportado pelo `git status`.

### 13.3 O que a suíte não demonstra

- Leitura correta de todo arquivo real e todas as variantes de Office/PDF.
- Persistência real após fechamento/reinício e comportamento com quota.
- Integridade visual do DOCX exportado em Word/LibreOffice para todos os templates.
- Fluxo de download, preview e PDF em cada navegador.
- Funcionamento offline da PWA e assets locais de OCR após instalação.
- Permissões/câmera e consumo de memória em dispositivos móveis.
- Integração dos módulos de Biblioteca/Histórico/Configurações.

## 14. Falhas identificadas

1. **Biblioteca com alcance menor que a expectativa de “modelo”:** persiste associações, não o DOCX original. Reutilização requer nova importação do contrato.
2. **Histórico sem recuperação de resultado:** guarda metadados e não fornece re-download, replay ou auditoria detalhada histórica.
3. **Limpeza com escopo excessivo:** `localStorage.clear()` pode apagar chaves de outros recursos do mesmo origin.
4. **Sem backup ou portabilidade de dados locais:** remoção/perda do storage não tem recuperação implementada.
5. **Validação ponta a ponta incompleta:** testes concentram-se em dois módulos do core; UI, storage, PWA e scanner estão sem automação observada.
6. **Possível corrupção de codificação em strings da base:** inspeções de texto retornaram sequências como `NÃ£o` em arquivos fonte. Como a saída da ferramenta pode depender de decodificação do terminal, requer confirmação por inspeção dos bytes antes de tratar como defeito definitivo. Nenhum arquivo foi corrigido nesta tarefa.

## 15. Funcionalidades incompletas

1. Biblioteca chamada de “Modelos” não armazena o arquivo/modelo DOCX, não oferece versionamento, renomear registro existente, importação/exportação ou backup.
2. Histórico não contém artefatos, relatório completo, detalhes recuperáveis, exclusão individual ou retomada.
3. Sem sincronização/transferência de mapeamentos, histórico e preferências entre dispositivos.
4. Scanner fornece corte retangular simples/ajuste rápido, mas não correção de perspectiva identificada; a implementação não deve ser descrita como digitalização com perspectiva corrigida.
5. OCR revisável é convertido para CSV de uma coluna “Texto” ao encaminhar ao fluxo; não foi encontrada extração tabular estruturada especial a partir do OCR.
6. PWA tem configuração de instalação/cache, mas seu funcionamento offline não foi validado em navegador/dispositivo real.
7. Exportação individual e ZIP não têm persistência pós-download na plataforma; para recuperar exige repetir o processamento, caso os arquivos-fonte ainda estejam disponíveis.

## 16. Riscos de perda de dados

| Risco | Dados afetados | Condição/causa observada ou inferida |
|---|---|---|
| Encerramento/reload durante processamento | Arquivos em memória, previews, OCR editável, lote e resultado | Não há persistência de artefatos em RAM para restauração. |
| Limpeza de dados do site/origin | Mapeamentos, histórico, preferências e possivelmente cache PWA | `localStorage` é local à origem; não há backup. |
| Uso de outro browser/perfil/domínio | Acesso a todos os registros locais antigos | Storage não é compartilhado entre origens/perfis. |
| Storage cheio/bloqueado | Novos mapeamentos, histórico ou preferências | `localStorage.setItem` pode falhar; sem fallback persistente. |
| Exclusão de arquivo baixado | Documento final/ZIP no sistema | Histórico não contém cópia para restaurar. |
| Pressão de memória em lote/imagens | Sessão e artefatos ainda não baixados | Operações mantêm estruturas/Blob em memória; não há limite/benchmark. |
| Ação “Limpar dados” | Todas as chaves de `localStorage` do origin | Código chama `localStorage.clear()`, não somente remoção de chaves DOC.OS. |
| Navegação privada/desinstalação | Persistência local, conforme plataforma/browser | Comportamento de storage/cache varia e não foi testado. |

## 17. Recomendações de correção e evolução

As recomendações abaixo não foram implementadas.

1. **Clarificar conceito e retenção:** distinguir no produto “mapeamento salvo” de “modelo documental com arquivo”. Definir se armazenar templates/saídas é requisito, retenção esperada e consentimento necessário.
2. **Decidir estratégia de recuperação antes de criar storage:** alternativas incluem armazenar bytes localmente, exportar pacote de mapeamento/template sob ação explícita, ou manter apenas metadados e exigir reprocessamento. Avaliar privacidade, quota, compatibilidade e exclusão para cada opção.
3. **Restringir limpeza:** se o objetivo é limpar dados DOC.OS, remover somente as chaves de namespace correspondentes e explicar o escopo; incluir confirmação consciente e atualizar medição/cache conforme especificação aprovada.
4. **Cobrir persistência com testes:** salvar/listar/carregar/duplicar/excluir, migração de formato, dados malformados, erro de quota e limpeza sem interferir em dados de outras chaves.
5. **Cobrir fluxos ponta a ponta:** importação → mapeamento → auditoria → preview → download; lote → falha parcial → ZIP; scanner → câmera/fallback → PDF/OCR, sem dados reais.
6. **Validar PWA em ambiente real:** instalar, reabrir offline, atualizar service worker, verificar worker/core/idioma OCR e confirmar que os arquivos do usuário não são precacheados.
7. **Executar benchmarks controlados:** selecionar fixtures não pessoais com tamanhos progressivos para planilhas, documentos, imagens e lotes; medir memória, tempo e comportamento de erro em desktop/mobile.
8. **Verificar encoding com bytes:** confirmar os arquivos com ferramenta que não introduza conversão do terminal e corrigir somente em mudança autorizada e testada.
9. **Revisar segurança de parsing:** acompanhar versões e advisories das dependências que processam ZIP/XML/PDF/planilhas; considerar limites defensivos de tamanho/complexidade e erros amigáveis.
10. **Documentar a privacidade com precisão:** separar processamento local, dados mantidos em RAM, dados gravados em `localStorage`, cache PWA e arquivos exportados para o sistema.

## 18. Priorização das próximas implementações

| Prioridade | Item | Justificativa e critério de saída sugerido |
|---|---|---|
| P0 — decisão de produto | Definir o significado de “modelo” e requisitos de retenção/recuperação. | A arquitetura precisa saber se a biblioteca guarda mapeamentos ou arquivos; definir consentimento, escopo e exclusão antes de persistir documentos. |
| P1 — segurança operacional | Delimitar e testar a limpeza de dados locais. | Limpeza deve afetar apenas dados aprovados; teste prova preservação de chaves externas ao DOC.OS. |
| P1 — verificabilidade | Adicionar testes para storages e fluxos críticos de UI/exportação. | Testes exercitam sucesso, falha parcial, refresh e quotas simuladas sem dados pessoais. |
| P1 — integridade e portabilidade | Definir backup/restauração local de mapeamentos, se requisito confirmado. | Formato versionado, validação, importação/exportação explícita e teste de round-trip. |
| P2 — recuperação | Se autorizado, implementar mecanismo explícito para recuperar/reprocessar artefatos. | Especificar local de persistência, prazo, exclusão e limites; demonstrar recuperação após fechar/reabrir. |
| P2 — mobile/PWA | Validar scanner, OCR e modo offline nos browsers suportados. | Matriz de dispositivo/browser e resultados documentados para câmera, assets, cache e falhas. |
| P3 — escala | Medir tamanho/tempo/RAM para entradas progressivas. | Publicar limites operacionais baseados em testes, incluindo erro controlado em aparelhos modestos. |

---

**Encerramento da auditoria:** nenhuma implementação foi realizada. O arquivo registra o estado observado no commit `ade62917` e o resultado de testes da execução desta auditoria; não substitui validação manual de browser ou revisão de segurança especializada.
