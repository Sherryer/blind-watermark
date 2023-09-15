const matrixPassword = require('../utils/matrixPassword');
const wasmMartixPassword = require('../wasm/mp-float/index');
const strided = require('../utils/strided');
const againGroup = require('../utils/againGroup');
const privateWt = require('../utils/privateWt');

const d1 = 36;
const d2 = 20;
// js 单次与 wasm 交互最大使用内存空间
const MaxShareMemory = 3 * 1024 * 1024; // 字节

const encodeData = ({ lowChannel, heightChannel, wmBoolList, fullRowNun, fullColumnNun }) => {
    // let lowChannelBlockList = [];
    let wmLength = wmBoolList.length;
    lowChannel.forEach((channel, index) => {
        let position = 0;
        for (let row = 0; row < fullRowNun; row++) {
            for (let column = 0; column < fullColumnNun; column++) {
                let item = channel[row][column];
                let password = wmBoolList[position % wmLength];
                position++;
                channel[row][column] = matrixPassword.encode(item, password);

                // lowChannelBlockList.push({
                //     index: position + index * fullRowNun * fullColumnNun,
                //     // before: item,
                //     after: channel[i][j]
                // })
            }
        }
    });

    // window.lowChannelBlockList = lowChannelBlockList;

    let [R, G, B] = lowChannel.map((channel, index) => {
        let towDData = strided.spreadStrided4(channel);  // 2 维化
        return privateWt.idwt(towDData, heightChannel[index]);
    });

    return Promise.resolve([R, G, B])
}

const encodeDataByWasm = ({ lowChannel, heightChannel, wmBoolList, fullRowNun, fullColumnNun, blockShape }) => {
    console.log('通过 wasm 编码');

    let maxTransLength = MaxShareMemory / 4; // 使用 HEAPF32 类型，每位长度 4 个字节
    let wmLength = wmBoolList.length;
    console.log('wmLength', wmLength);
    let oneCyclicLength = blockShape * blockShape * wmLength; // 能够包含一个完整 wm 的数组长度
    let transDataMaxLength = ~~ (maxTransLength / oneCyclicLength) * oneCyclicLength;

    console.log('oneCyclicLength', oneCyclicLength);
    console.log('transDataMaxLength', transDataMaxLength);

    lowChannel.forEach((channel) => {
        // 过滤出 blockShape * blockShape 的方阵，只对方阵加密
        const wholeMatrix = channel.map((row, index) => {
            if (index < fullRowNun) {
                return row.slice(0, fullColumnNun);
            }
            return [];
        })
        const flatChannel = wholeMatrix.flat(3);
        // blockShape
        const transArrContent = againGroup(flatChannel, transDataMaxLength);
        // console.log('flatChannel', flatChannel);
        // console.log('transArr', transArrContent);
        const transResultArr = transArrContent.map((transItem) => {
            return transEncode32(transItem, blockShape, wmBoolList);
        })
        console.log(transResultArr);
        // 把 transResultArr 整理回和 channel 一样的的四纬数据结构
        const againArr = againGroup(againGroup(againGroup(transResultArr.flat(), blockShape), blockShape), fullColumnNun)
        // 把被过滤掉的非方阵拼凑回来
        const res = channel.map((row, index) => {
            if (index < fullRowNun) {
                return [...againArr[index], ...row.slice(fullColumnNun)];
            }
            return row;
        })
        return res;
    })


    // lowChannel 为 4 纬数组
    let [R, G, B] = lowChannel.map((channel, index) => {
        let towDData = strided.spreadStrided4(channel);  // 2 维化
        return privateWt.idwt(towDData, heightChannel[index]);
    });

    return Promise.resolve([R, G, B])
}

const transEncode32 = (transItem, blockShape, wmBoolList) => {
    let wmLength = wmBoolList.length;
    let dataLength = transItem.length;

    const dataPtr = wasmMartixPassword._malloc(4 * dataLength); // 通道数据指针
    const dataPoint = dataPtr >> 2;

    const wmPtr = wasmMartixPassword._malloc(4 * wmLength); // 水印 boollist 指针
    const wm = wmPtr >> 2;
    for (let i = 0; i < dataLength; i++) {
        wasmMartixPassword.HEAPF32[dataPoint + i] = transItem[i];
    }
    for (let i = 0; i < wmLength; i++) {
        wasmMartixPassword.HEAPF32[wm + i] = wmBoolList[i];
    }

    const encodeResPtr = wasmMartixPassword._encodeTrans(dataPtr, dataLength, wmPtr, wmLength, blockShape, d1, d2);
    const encodeArr = [];
    for (let i = 0; i < dataLength; i++) {
        encodeArr.push(wasmMartixPassword.HEAPF32[(encodeResPtr >> 2) + i]);
    }
    wasmMartixPassword._free(dataPtr);
    wasmMartixPassword._free(wmPtr);
    wasmMartixPassword._free_buf(encodeResPtr);
    return encodeArr;
}

const wasmMartixPasswordEncode32 = (item, password) => {
    const length = item.length;
    const flatItem = item.flat();
    const ptr = wasmMartixPassword._malloc(4 * length * length);

    // 赋初值
    const point = ptr >> 2;
    for (let i = 0; i < length * length; i++) {
        // console.log('flatItem[i]', flatItem[i]);
        wasmMartixPassword.HEAPF32[point + i] = flatItem[i]
    }

    const encodeResPtr = wasmMartixPassword._encode(ptr, length, Number(password), d1, d2);

    const encodeArr = [];
    for (let i = 0; i < length * length; i++) {
        // 每位 HEAPF32 占 4 字节
        encodeArr.push(wasmMartixPassword.HEAPF32[(encodeResPtr >> 2) + i]);
    }

    wasmMartixPassword._free(ptr);
    wasmMartixPassword._free_buf(encodeResPtr);
    return againGroup(encodeArr, length);
}


module.exports = async ({
    lowChannel,
    heightChannel,
    wmBoolList,
    blockShape,
    useWasm,
}) => {
    let fullRowNun, fullColumnNun;

    lowChannel = lowChannel.map((channal) => {
        let obj = strided.strided4(channal, blockShape);
        fullRowNun = obj.fullRowNun;
        fullColumnNun = obj.fullColumnNun;
        return obj.result
    });

    // const wasmMartixPasswordEncode = (item, password) => {
    //     const length = item.length;
    //     const flatItem = item.flat();
    //     const ptr = wasmMartixPassword._malloc(8 * length * length);
    //
    //     // 赋初值
    //     const point = ptr >> 3;
    //     for (let i = 0; i < length * length; i++) {
    //         // console.log('flatItem[i]', flatItem[i]);
    //         wasmMartixPassword.HEAPF64[point + i] = flatItem[i]
    //     }
    //
    //     const encodeResPtr = wasmMartixPassword._encode(ptr, length, Number(password));
    //
    //     const encodeArr = [];
    //     for (let i = 0; i < length * length; i++) {
    //         encodeArr.push(wasmMartixPassword.HEAPF64[(encodeResPtr >> 3) + i]);
    //     }
    //
    //     wasmMartixPassword._free(ptr);
    //     wasmMartixPassword._free_buf(encodeResPtr);
    //     return againGroup(encodeArr, length);
    // }

    if (useWasm) {
        await wasmMartixPassword.onload;
        return encodeDataByWasm({ lowChannel, heightChannel, wmBoolList, fullRowNun, fullColumnNun, blockShape });
    }
    return encodeData({ lowChannel, heightChannel, wmBoolList, fullRowNun, fullColumnNun })
};
