var picture_dir = 'images/';
var externalDict = '';
var englishDict = '';

function stopSpinningCursor() {
    // Turn off spinning cursor
    var body = document.getElementsByTagName("BODY")[0];
    body.classList.remove("waiting");
}

window.addEventListener("load", function() {
  stopSpinningCursor();
  addListeners()

  if (!isElectron()) {
    var settings = document.getElementById('settings-non-electron')
    settings.innerHTML = 'View or change <a href="Settings.cgi">current settings</a>.<br/>'
  }

  var dio_form = document.getElementById("form");
  if (dio_form.externalDict) {
    externalDict = dio_form.externalDict.value    
  }
  if (dio_form.englishDict) {
    englishDict = dio_form.englishDict.value
  }

  // Inject Search Bar
  var searchBar = document.createElement('div');
  searchBar.id = 'diogenes-search-bar';
  searchBar.innerHTML = '/<input id="diogenes-search-input" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">';
  document.body.appendChild(searchBar);
  var searchInput = document.getElementById('diogenes-search-input');

  // Inject Help Modal
  var helpModal = document.createElement('div');
  helpModal.id = 'diogenes-help-modal';
  helpModal.innerHTML = `
    <h2>Keyboard Shortcuts</h2>
    <dl>
      <dt>h / k</dt><dd>Previous word</dd>
      <dt>l / j</dt><dd>Next word</dd>
      <dt>w / b</dt><dd>Next/Prev word</dd>
      <dt>j / k</dt><dd>Down/Up line</dd>
      <dt>0 / $</dt><dd>Start/End of line</dd>
      <dt>gg / G</dt><dd>Start/End of text</dd>
      <dt>/</dt><dd>Search</dd>
      <dt>n / N</dt><dd>Next/Prev match</dd>
      <dt>Enter</dt><dd>Lookup definition</dd>
      <dt>?</dt><dd>Toggle help</dd>
      <dt>Esc</dt><dd>Close search/help</dd>
    </dl>
    <div style="text-align: center; margin-top: 15px; color: #666; font-size: 0.9em;">
      Definition auto-loads on pause.
    </div>
  `;
  document.body.appendChild(helpModal);

  function toggleHelp() {
      if (helpModal.style.display === 'block') {
          helpModal.style.display = 'none';
      } else {
          helpModal.style.display = 'block';
      }
  }

  // Word navigation state
  var navigationState = {
    words: getAllWords(),
    currentWord: -1,
    mode: 'NORMAL',
    debounceTimer: null,
    keyBuffer: '',
    bufferTimer: null,
    matches: [],
    currentMatchIndex: -1
  };

  function activateSearch() {
      navigationState.mode = 'SEARCH';
      searchBar.style.display = 'block';
      searchInput.value = '';
      searchInput.focus();
  }

  function deactivateSearch() {
      navigationState.mode = 'NORMAL';
      searchBar.style.display = 'none';
      searchInput.blur();
      document.body.focus();
  }
  
  function executeSearch(query) {
      if (!query) return;
      
      navigationState.matches = [];
      var lowerQuery = query.toLowerCase();
      
      for (var i = 0; i < navigationState.words.length; i++) {
          if (navigationState.words[i].textContent.toLowerCase().indexOf(lowerQuery) !== -1) {
              navigationState.matches.push(i);
          }
      }
      
      if (navigationState.matches.length > 0) {
          var nextMatch = navigationState.matches.find(idx => idx > navigationState.currentWord);
          if (nextMatch === undefined) nextMatch = navigationState.matches[0];
          
          moveHighlight(nextMatch);
          navigationState.currentMatchIndex = navigationState.matches.indexOf(nextMatch);
      } else {
          alert('Pattern not found: ' + query);
      }
  }

  function nextMatch() {
      if (navigationState.matches.length === 0) return;
      navigationState.currentMatchIndex = (navigationState.currentMatchIndex + 1) % navigationState.matches.length;
      moveHighlight(navigationState.matches[navigationState.currentMatchIndex]);
  }
  
  function prevMatch() {
      if (navigationState.matches.length === 0) return;
      navigationState.currentMatchIndex = (navigationState.currentMatchIndex - 1 + navigationState.matches.length) % navigationState.matches.length;
      moveHighlight(navigationState.matches[navigationState.currentMatchIndex]);
  }

  function triggerLookup() {
      if (navigationState.currentWord != -1) {
          var word = navigationState.words[navigationState.currentWord];
          if (word.dataset.lang && word.dataset.word) {
               sendRequest('parse', word.dataset.lang, word.dataset.word);
          } else if (word.onclick) {
               // Fallback for old pages cached or without data attributes
               word.onclick.call(word);
          }
      }
  }

  function moveHighlight(newIndex) {
      if (newIndex >= 0 && newIndex < navigationState.words.length) {
        navigationState.currentWord = newIndex;
        highlight(navigationState.words[navigationState.currentWord]);
        navigationState.words[navigationState.currentWord].scrollIntoView({block: "center"});
        
        clearTimeout(navigationState.debounceTimer);
        navigationState.debounceTimer = setTimeout(triggerLookup, 250);
      }
  }

  function findVerticalNeighbor(direction) {
      if (navigationState.currentWord === -1) return -1;
      
      var currentRect = navigationState.words[navigationState.currentWord].getBoundingClientRect();
      var currentCenter = currentRect.left + currentRect.width / 2;
      
      var bestIndex = -1;
      var minHorizontalDist = Infinity;
      var targetRowCoord = -1;
      
      if (direction === 1) { // Down
          for (var i = navigationState.currentWord + 1; i < navigationState.words.length; i++) {
              var rect = navigationState.words[i].getBoundingClientRect();
              
              // Look for the first row below (with slight overlap tolerance)
              if (rect.top >= currentRect.bottom - 5) { 
                  if (targetRowCoord === -1) targetRowCoord = rect.top;
                  
                  // Stop if we hit the line after the next line (approx 20px tolerance)
                  if (rect.top > targetRowCoord + 15) break;
                  
                  var hDist = Math.abs((rect.left + rect.width / 2) - currentCenter);
                  if (hDist < minHorizontalDist) {
                      minHorizontalDist = hDist;
                      bestIndex = i;
                  }
              }
          }
      } else { // Up
          for (var i = navigationState.currentWord - 1; i >= 0; i--) {
              var rect = navigationState.words[i].getBoundingClientRect();
              
              // Look for the first row above
              if (rect.bottom <= currentRect.top + 5) {
                  if (targetRowCoord === -1) targetRowCoord = rect.bottom;
                  
                  if (rect.bottom < targetRowCoord - 15) break;
                  
                  var hDist = Math.abs((rect.left + rect.width / 2) - currentCenter);
                  if (hDist < minHorizontalDist) {
                      minHorizontalDist = hDist;
                      bestIndex = i;
                  }
              }
          }
      }
      return bestIndex;
  }

  function findLineBoundary(direction) {
      if (navigationState.currentWord === -1) return -1;
      var currentRect = navigationState.words[navigationState.currentWord].getBoundingClientRect();
      var targetIndex = navigationState.currentWord;
      
      if (direction === -1) { // Start of line (0)
          for (var i = navigationState.currentWord - 1; i >= 0; i--) {
              var rect = navigationState.words[i].getBoundingClientRect();
              if (Math.abs(rect.top - currentRect.top) > 5) break; // Line change
              targetIndex = i;
          }
      } else { // End of line ($)
          for (var i = navigationState.currentWord + 1; i < navigationState.words.length; i++) {
              var rect = navigationState.words[i].getBoundingClientRect();
              if (Math.abs(rect.top - currentRect.top) > 5) break; // Line change
              targetIndex = i;
          }
      }
      return targetIndex;
  }

  var normalModeMap = {
      'j': () => {
          var idx = findVerticalNeighbor(1);
          if (idx !== -1) moveHighlight(idx);
      },
      'l': () => moveHighlight(navigationState.currentWord + 1),
      'w': () => moveHighlight(navigationState.currentWord + 1),
      'ArrowRight': () => moveHighlight(navigationState.currentWord + 1),
      
      'k': () => {
          var idx = findVerticalNeighbor(-1);
          if (idx !== -1) moveHighlight(idx);
      },
      'h': () => moveHighlight(navigationState.currentWord - 1),
      'b': () => moveHighlight(navigationState.currentWord - 1),
      'ArrowLeft': () => moveHighlight(navigationState.currentWord - 1),

      '0': () => moveHighlight(findLineBoundary(-1)),
      '$': () => moveHighlight(findLineBoundary(1)),
      'G': () => moveHighlight(navigationState.words.length - 1),
      'g': () => {
          if (navigationState.keyBuffer === 'g') {
              moveHighlight(0); // gg
              navigationState.keyBuffer = '';
              clearTimeout(navigationState.bufferTimer);
          } else {
              navigationState.keyBuffer = 'g';
              clearTimeout(navigationState.bufferTimer);
              navigationState.bufferTimer = setTimeout(() => { navigationState.keyBuffer = ''; }, 1000);
          }
      },

      'Enter': () => {
          triggerLookup();
      },
      '/': () => {
          activateSearch();
          // prevent '/' from being typed in the input if we just focused it
          setTimeout(() => searchInput.value = '', 0);
      },
      'n': () => nextMatch(),
      'N': () => prevMatch(),
      '?': () => toggleHelp()
  };

  document.addEventListener('keydown', event => {
    // Escape always closes overlays
    if (event.key === 'Escape') {
        deactivateSearch();
        helpModal.style.display = 'none';
        return;
    }

    // If in SEARCH mode, handle special keys
    if (navigationState.mode === 'SEARCH') {
        if (event.key === 'Enter') {
            event.preventDefault();
            executeSearch(searchInput.value);
            deactivateSearch();
        }
        // Let other keys type into the input
        return;
    }

    // Don't handle keys if user is typing in an input field (except our search input, handled above)
    if (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA') {
      return;
    }
    
    if (navigationState.words.length == 0) {
      return;
    }

    if (navigationState.mode === 'NORMAL') {
        if (normalModeMap[event.key]) {
            event.preventDefault();
            normalModeMap[event.key]();
        }
    }
  });
  
  // If we have jumped to a passage from a lexicon, show that entry again after loading.
  if (dio_form.JumpFromShowLexicon &&
      dio_form.JumpFromShowLexicon.value == 'yes') {
    jumpFrom();
  }
  // If we have stored a previous Perseus query, provide facility to show it again.
  else if (dio_form.JumpFromQuery.value &&
           dio_form.JumpFromQuery.value != '') {
    var restore = document.getElementById('header_restore');
    restore.classList.remove('invisible');
  }

  // Auto-highlight first word on page load (so cursor is visible immediately)
  if (navigationState.words.length > 0) {
    // Use setTimeout to ensure DOM is fully rendered
    setTimeout(function() {
      moveHighlight(0);
    }, 100);
  }
})

function getAllWords() {
    var wordLinks = [];
    var mainContent = document.getElementById('main_window');
    if (mainContent) {
        var links = mainContent.getElementsByTagName('a');
        for (var i = 0; i < links.length; i++) {
            // Check for data attributes OR onclick handler that looks like a parse command
            // AND ensure it's not a navigation button (which might have onclick="history.back()" etc)
            if ((links[i].dataset.word && links[i].dataset.lang) || 
                (links[i].onclick && links[i].getAttribute('onclick').indexOf('parse_') !== -1)) {
                wordLinks.push(links[i]);
            }
        }
    }
    return wordLinks;
}

function addListeners () {
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' || event.keyCode === 27) {
      sidebarDismiss();
    }
    if ((event.metaKey || event.ctrlKey) && event.code == 'Period') {
      document.getElementById('browser_forward_submit').click();
    }
    if ((event.metaKey || event.ctrlKey) && event.code == 'Comma') {
      document.getElementById('browser_back_submit').click();
    }
  })
}

function isElectron () {
    if (typeof navigator === 'object' && typeof navigator.userAgent === 'string' && navigator.userAgent.indexOf('Electron') >= 0) {
        return true;
    }
}

async function openPDF (path) {
  var dio_form = document.getElementById("form");
  var externalPdfViewer = dio_form.externalPdfViewer.value
  if (path) {
    if (isElectron()) {
      var retVal = await window.electron.showPDF(path, externalPdfViewer)
      // Always seems to return false
      // if (!retVal) {
      //   window.open(path)
      // }
    }
    else {
      window.open(path)
    }
  }
}


// Select All for the checkboxes
function setAll() {
    with (document.form) {
        for (i = 0; i < elements.length; i++) {
            if (elements[i].name == "word_list" ||
                elements[i].name == "author_list" ||
                elements[i].name == "works_list" ||
                elements[i].name == "lemma_list") {
                elements[i].checked = true;
                elements[i].selected = true;
            }
        }
    }
}

function PerseusURI (action, lang, query, popup, enc) {
  var uri = `Perseus.cgi?do=${action}&lang=${lang}&q=${query}`
  if (popup) {
    uri = uri + `&popup=${popup}`
  }
  if (enc) {
    uri = uri + `&inp_enc=${enc}`
  }
  if (externalDict) {
    encodedDict = encodeURIComponent(externalDict)
    uri = uri + `&dict=${encodedDict}`
  }
  return uri
}

// AJAX stuff
var req = null;

function new_page (action, lang, query){
  // Popup page
  window.location.href = PerseusURI(action, lang, query, 1) 
}

function sendRequest(action, lang, query, enc) {
  // Spinning cursor
  var body = document.getElementsByTagName("BODY")[0]
  body.classList.add("waiting")
  
  // Save the Perseus query in main page to reinstate it after JumpTo
  var dio_form = document.getElementById("form")
  dio_form.JumpFromQuery.value = query
  dio_form.JumpFromAction.value = action
  dio_form.JumpFromLang.value = lang
  
  /* If we just want a popup, skip the AJAX fancy stuff*/
  var sidebar = document.getElementById("sidebar")
  var sidebarClass = sidebar.getAttribute("class")
  if (sidebarClass == "sidebar-popup") {
    try {
      var perseusWin = window.open(PerseusURI(action, lang, query, 1),
                                   'Perseus Data')
    } catch(e) { alert('You have requested that Perseus data be displayed in a pop-up window, but you appear to have disallowed pop-ups from this web site. '
                       + e )
    }
  }
  else if (sidebarClass == "sidebar-newpage") {
    new_page(action, lang, query)
  }
  else {
    /* Check for running connections */
    if (req != null && req.readyState != 0 && req.readyState != 4) {
      req.abort()
    }
    if (window.XMLHttpRequest) {
      req = new XMLHttpRequest()     // Firefox, Safari, ...
    } else if (window.ActiveXObject) {
      req = new ActiveXObject("Microsoft.XMLHTTP")  // Internet Explorer
    }
    req.onreadystatechange = stateHandler
    // For safety, we should really use encodeURIComponent() to
    // encode these params and then decode them in Perseus.cgi.
    // Enc is to send utf8 from user input, as opposed to text links,
    // which use transliteration.
    var uri = PerseusURI(action, lang, query, false, enc)
    req.open("GET", uri);
    req.send();
    
    return true;
  }
  return true;
}

function stateHandler() {
    if (req.readyState == 4) {
        if (req.status && req.status == 200) {
            showPerseus();
        }
        /* IE returns a status code of 0 on some occasions, so ignore this case */
        else if (req.status != 0)
        {
            failedConnect();
        }
    }
    return true;
}

function failedConnect () {
    alert("Could not get Perseus data!");
}

function showPerseus () {
    var sidebar = document.getElementById("sidebar");
    if (sidebar == null) {
        alert("Error: no sidebar");
    }
    else {
        sidebar.innerHTML = req.responseText;
    }
    var sidebarClass = sidebar.getAttribute("class");
    if (sidebarClass == "sidebar-full") {
        var mainWindow = document.getElementById("main_window");
        mainWindow.setAttribute("class", "main-hidden");
    }
    var splash = document.getElementById("splash");
    if (splash) {
        sidebarFullscreen();
    }
    else {
        sidebarControl();
    }
    // Turn off spinning cursor
    var body = document.getElementsByTagName("BODY")[0];
    body.classList.remove("waiting");
}

function sidebarControl () {
    var sidebar = document.getElementById("sidebar");
    var sidebarClass = sidebar.getAttribute("class");
    var sidebarControl = document.getElementById("sidebar-control");
    var splash = document.getElementById("splash");

    if (splash) {
        // Do not show split screen control on splash.
        sidebarControl.innerHTML =
            '<a onClick="sidebarDismiss();">' +
            `<img id="dismiss" src="${picture_dir}dialog-close.png" srcset="${picture_dir}dialog-close.hidpi.png 2x" alt="Dismiss" /><div class="dismiss_button_text">Dismiss</div></a>`;
    }
    else {
        if (sidebarClass == 'sidebar-split') {
            sidebarControl.innerHTML =
                '<a onClick="sidebarFullscreen();">' +
                `<img id="fullscreen" src="${picture_dir}view-fullscreen.png" srcset="${picture_dir}view-fullscreen.hidpi.png 2x" alt="Fullscreen" /></a>`;
        } else if (sidebarClass == 'sidebar-full') {
            sidebarControl.innerHTML =
            '<a onClick="sidebarSplitscreen();">' +
            `<img id="splitscreen" src="${picture_dir}view-restore.png" srcset="${picture_dir}view-restore.hidpi.png 2x" alt="Split Screen" /></a>`;
        }
        sidebarControl.innerHTML +=
            '<a onClick="sidebarDismiss();">' +
            `<img id="dismiss" src="${picture_dir}dialog-close.png" srcset="${picture_dir}dialog-close.hidpi.png 2x" alt="Dismiss" /></a>`;
    }
}

function sidebarDismiss () {
    var sidebar = document.getElementById("sidebar");
    var mainWindow = document.getElementById("main_window");
    var sidebarControl = document.getElementById("sidebar-control");
    sidebar.innerHTML = "";
    sidebarControl.innerHTML = "";
    mainWindow.setAttribute("class", "main-full");
    if (current_parse) {
        current_parse.classList.remove("highlighted-word");
    }
}

function sidebarFullscreen () {
    var sidebar = document.getElementById("sidebar");
    var mainWindow = document.getElementById("main_window");
    sidebar.setAttribute("class", "sidebar-full");
    mainWindow.setAttribute("class", "main-hidden");
    sidebarControl();
}

function sidebarSplitscreen () {
    var sidebar = document.getElementById("sidebar");
    var mainWindow = document.getElementById("main_window");
    sidebar.setAttribute("class", "sidebar-split");
    mainWindow.setAttribute("class", "main-full");
    sidebarControl();
}

var current_parse
function highlight (element) {
    if (current_parse) {
        current_parse.classList.remove("highlighted-word");
    }
    current_parse = element
    current_parse.classList.add("highlighted-word");
}

// For historical reasons, element and its text content are passed
// separately; this also permits us to parse all of a hyphenated word
// while highlighting the part that was clicked.
function parse_grk (word, element) {
    if (typeof element !== 'undefined') { highlight(element) }
    sendRequest("parse", "grk", word);
}
function parse_lat (word, element) {
    if (typeof element !== 'undefined') { highlight(element) }
    sendRequest("parse", "lat", word);
}
function parse_eng (word, element) {
  if (typeof element !== 'undefined') { highlight(element) }
  var features = 'width=600,height=600,left=' + (window.screen.width - 600) + ',top=' + (window.screen.height - 600)
  if (englishDict == 'gcide') {
    try {
      var perseusWin = window.open(PerseusURI('parse', 'eng', word, true),
                                   'Gcide (Webster 1913)', features)
    } catch(e) {
      alert('Please enable pop-ups. '+ e )
    }
  }
  else {
    var href = englishDict + word
    window.open(href, 'English Dictionary', features)
  }
}

// These put the results in a new page
function parse_grk_page (word) {
    new_page("parse", "grk", word);
}
function parse_lat_page (word) {
    new_page("parse", "lat", word);
}
function parse_eng_page (word) {
    new_page("parse", "eng", word);
}

function getEntrygrk (loc) {
    sendRequest("get_entry", "grk", loc);
    window.scrollTo(0,0);
}
function getEntrylat (loc) {
    sendRequest("get_entry", "lat", loc);
    window.scrollTo(0,0);
}
function getEntryeng (loc) {
    sendRequest("get_entry", "eng", loc);
    window.scrollTo(0,0);
}

function prevEntrygrk (loc) {
    sendRequest("prev_entry", "grk", loc);
    window.scrollTo(0,0);
}
function prevEntrylat (loc) {
    sendRequest("prev_entry", "lat", loc);
    window.scrollTo(0,0);
}
function prevEntryeng (loc) {
    sendRequest("prev_entry", "eng", loc);
    window.scrollTo(0,0);
}

function nextEntrygrk (loc) {
    sendRequest("next_entry", "grk", loc);
    window.scrollTo(0,0);
}
function nextEntrylat (loc) {
    sendRequest("next_entry", "lat", loc);
    window.scrollTo(0,0);
}
function nextEntryeng (loc) {
    sendRequest("next_entry", "eng", loc);
    window.scrollTo(0,0);
}

function jumpTo (loc) {
    var dio_form = document.getElementById("form");
    dio_form.JumpToFromPerseus.value = loc;
    document.form.submit();
}

function jumpFrom (loc) {
    // After jumping to a new text passage, show the lexicon entry from whence we have jumped in sidebar.
    var dio_form = document.getElementById("form");
    var query = dio_form.JumpFromQuery.value;
    var action = dio_form.JumpFromAction.value;
    var lang = dio_form.JumpFromLang.value;
    sendRequest(action, lang, query);
}

function getFont () {
    var dio_form = document.getElementById("form");
    return dio_form.FontName.value;
}

function toggleLemma (num) {
    var img = document.getElementById("lemma_"+num);
    if (img.getAttribute("src") == picture_dir + "opened.png") {
        img.setAttribute("src",picture_dir + "closed.png");
        img.setAttribute("srcset",picture_dir + "closed.hidpi.png 2x");
        var span = document.getElementById("lemma_span_"+num);
        span.setAttribute("class", "lemma_span_invisible");

    }
    else if (img.getAttribute("src") == picture_dir + "closed.png") {
        img.setAttribute("src",picture_dir + "opened.png");
        img.setAttribute("srcset",picture_dir + "opened.hidpi.png");
        var span = document.getElementById("lemma_span_"+num);
        span.setAttribute("class", "lemma_span_visible");
    }
}

function selectVisible (bool) {
    var elements = document.form.getElementsByTagName("span");
    for (i = 0; i < elements.length; i++) {
        if (elements[i].className == "lemma_span_visible") {
            var subspan = elements[i].getElementsByTagName("span");
            for (j = 0; j < subspan.length; j++) {
                if (subspan[j].className == "form_span_visible") {
//                     alert(boxes[j].className);
                    var boxes = subspan[j].getElementsByTagName("input");
                    boxes[0].checked = bool;
                    boxes[0].selected = bool;
                }
            }
        }
    }
}

function formFilter () {
    var text = document.getElementById('form_filter').value;
    var re = /[\s,]/;
    var textList = text.split(re);
    var elements = document.form.getElementsByTagName("span");
    for (i = 0; i < elements.length; i++) {
        var myClass = elements[i].className;
        if (myClass == "form_span_visible" || myClass == "form_span_invisible") {
            var infl = elements[i].getAttribute("infl");
//              alert(infl);
            for (var j = 0; j < textList.length; j++) {
//                 if (textList[j] != "" && infl.indexOf(textList[j]) != -1) {
                if (infl.indexOf(textList[j]) != -1) {
//                     alert(infl);
                    elements[i].className = "form_span_visible";
                }
                else {
                    elements[i].className = "form_span_invisible";
                }
            }
        }
    }
}

