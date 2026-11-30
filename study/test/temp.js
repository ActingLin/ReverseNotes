var rt = function () {
    function t() {
        return (65536 * (1 + Math["random"]()) | 0)["toString"](16)["substring"](1);
    }

    return function () {
        return t() + t() + t() + t();
    };
}();

var $_CCEp = (function () {
    let Ot = rt();
    return function (t) {
        if (t === true) {
            Ot = rt();
        }
        return Ot;
    };
})();
console.log($_CCEp())