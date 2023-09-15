const mix = require('./mixWmWasm');
const Worker = require('./mixWm.worker.js');

const createPromiseCallback = () => {
    let callback;
    let promise = new Promise((res) => {
        callback = (data) => {
            res(data)
        }
    });
    return [promise, callback]
};

const mixByWorker = (arg) => {
    const { lowChannel, heightChannel } = arg;
    let returmPromiseList = [];

    lowChannel.forEach((channel, index) => {
        let worker = new Worker.default();
        let [promise, callback] = createPromiseCallback();
        returmPromiseList.push(promise);
        worker.postMessage({
            ...arg,
            lowChannel: [lowChannel[index]],
            heightChannel: [heightChannel[index]],
        });
        worker.onmessage = (event) => {
            callback(event.data[0])
        };
    });
    return Promise.all(returmPromiseList)
}

const mixWatermark = (arg) => {
    const {
        type,
    } = arg;

    // return mix(arg);

    // 在 node中 或者 没有 Worker 时直接 mix
    if (type ===  'node' || !window.Worker) {
        return mix(arg)
    }
    // 通过 webWorker mix
    return mixByWorker(arg);
};

module.exports = mixWatermark;
